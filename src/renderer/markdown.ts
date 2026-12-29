import MarkdownIt, {
  type MarkdownIt as MarkdownItType,
  type StateCore,
  type StateInline,
  type StateBlock,
  type Token,
  type RendererRule,
} from 'markdown-it';
import type { HLJSApi } from 'highlight.js';
import DOMPurify from 'dompurify';

/** 已按需載入並註冊之 Highlight.js 實例（未載入前為 null） */
let registeredHljs: HLJSApi | null = null;

/**
 * 註冊或重置已載入之 Highlight.js 語法高亮實例。
 *
 * 一旦完成註冊，後續 `renderMarkdownToHtml` 將於 `markdown-it` 渲染階段直接同步上色，避免重繪閃爍。
 *
 * @param instance Highlight.js API 實例，傳入 null 可重置為未載入狀態（供測試使用）
 */
export function registerMarkdownHighlighter(instance: HLJSApi | null): void {
  registeredHljs = instance;
}

/**
 * 支援之 GitHub Alerts 類型清單。
 */
const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const;

/**
 * GitHub Alert 類型字串聯合型別。
 */
type AlertType = (typeof ALERT_TYPES)[number];

/**
 * GitHub Alerts 各類型對應之 Lucide SVG 圖示字串常數表。
 */
const ALERT_ICONS: Record<AlertType, string> = {
  note: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
  tip: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"></path></svg>',
  important: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
  warning: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
  caution: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
};

/**
 * 對純文字字串進行 HTML 特殊符號逸出處理，防止 XSS 與破壞 HTML 結構。
 *
 * @param str 原始純文字字串
 * @returns 逸出後的 HTML 安全字串
 */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 產生供 KaTeX 非同步渲染管線接管之獨立展示數學區塊 HTML 預留節點。
 *
 * 由 `$$...$$` 區塊規則與圍欄式 `math` 區塊規則共用，確保兩種語法之 DOM 結構、
 * 樣式套用與匯出行為完全一致。
 *
 * @param rawContent 已修剪首尾空白之原始 LaTeX 公式字串
 * @returns 包含 `data-math` 屬性之展示公式 HTML 字串
 */
function renderMathBlockHtml(rawContent: string): string {
  const escaped = encodeURIComponent(rawContent);
  return `<div class="katex-display-wrapper"><div class="katex-math-block" data-math="${escaped}">${escapeHtml(rawContent)}</div></div>\n`;
}

/**
 * 自行開發之 GitHub Flavored Alerts (GFM Alerts) 零外部相依 Token Stream 解析外掛。
 *
 * 在 Core 階段掃描 Blockquote Token 串流，若開頭段落具備 `[!NOTE]` 等標籤，
 * 則動態轉為 GFM Alert 容器標籤與標題列，支援內部多段落、清單、表格與程式碼區塊等完整巢狀結構。
 *
 * @param md MarkdownIt 解析器實例
 */
function gfmAlertsPlugin(md: MarkdownItType): void {
  md.core.ruler.after('block', 'gfm_alerts', (state: StateCore) => {
    const tokens = state.tokens;
    let i = 0;

    while (i < tokens.length) {
      if (tokens[i].type === 'blockquote_open') {
        // 尋找對應的 blockquote_close Token 位置
        let depth = 0;
        let closeIdx = -1;
        for (let j = i; j < tokens.length; j++) {
          if (tokens[j].type === 'blockquote_open') depth++;
          else if (tokens[j].type === 'blockquote_close') {
            depth--;
            if (depth === 0) {
              closeIdx = j;
              break;
            }
          }
        }

        if (closeIdx === -1) {
          i++;
          continue;
        }

        // 尋找 Blockquote 內部的第一個段落與 inline Token
        let paraOpenIdx = -1;
        let inlineIdx = -1;
        for (let k = i + 1; k < closeIdx; k++) {
          if (tokens[k].type === 'paragraph_open') {
            paraOpenIdx = k;
            if (k + 1 < closeIdx && tokens[k + 1].type === 'inline') {
              inlineIdx = k + 1;
            }
            break;
          }
        }

        if (inlineIdx !== -1) {
          const inlineToken = tokens[inlineIdx];
          const match = inlineToken.content.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*\n|\s+|$)/i);

          if (match) {
            const rawType = match[1].toLowerCase() as AlertType;
            if (ALERT_TYPES.includes(rawType)) {
              const title = match[1].toUpperCase();
              const icon = ALERT_ICONS[rawType];

              // 1. 將 blockquote_open 與 blockquote_close 改為 div Alert 容器
              tokens[i].tag = 'div';
              tokens[i].attrs = [['class', `markdown-alert markdown-alert-${rawType}`]];
              tokens[closeIdx].tag = 'div';

              // 2. 自 inline Token 內容剝除 [!TYPE] 標籤
              inlineToken.content = inlineToken.content.slice(match[0].length);

              // 同步修剪 inline.children 內部第一個 text token
              if (inlineToken.children && inlineToken.children.length > 0) {
                const firstChild = inlineToken.children[0];
                if (firstChild.type === 'text') {
                  const childMatch = firstChild.content.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*\n|\s+|$)/i);
                  if (childMatch) {
                    firstChild.content = firstChild.content.slice(childMatch[0].length);
                  }
                }
              }

              // 3. 建立 Alert 標題列 HTML Block Token
              const titleToken = new state.Token('html_block', '', 0);
              titleToken.content = `<div class="markdown-alert-title">${icon}<span>${title}</span></div>\n`;

              // 若第一段落僅包含 [!TYPE] 且剝除後無內容，則移除該空段落，避免產生多餘空白行
              const isInlineEmpty = !inlineToken.content.trim() &&
                (!inlineToken.children || inlineToken.children.every((c: Token) => !c.content || !c.content.trim()));

              if (isInlineEmpty && paraOpenIdx !== -1) {
                // 移除 paragraph_open, inline, paragraph_close (3 個 tokens) 並插入 titleToken
                tokens.splice(paraOpenIdx, 3, titleToken);
              } else {
                // 於 blockquote_open 正後方插入 titleToken
                tokens.splice(i + 1, 0, titleToken);
              }
            }
          }
        }
      }
      i++;
    }
    return true;
  });
}

/**
 * 自行開發之 GitHub Flavored Tasklists (GFM 任務核取清單) 零外部相依 AST 轉譯外掛。
 *
 * 掃描清單項目開頭之 `[ ]` 與 `[x]` 語法，自動為 `<li>` 注入 `.task-list-item` 類別，
 * 並在行首插入禁用狀態之 `<input type="checkbox">` 核取方塊元素。
 *
 * @param md MarkdownIt 解析器實例
 */
function gfmTasklistsPlugin(md: MarkdownItType): void {
  md.core.ruler.after('inline', 'gfm_tasklists', (state: StateCore) => {
    const tokens = state.tokens;

    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'list_item_open') {
        // 尋找此 list_item 內部的第一個 inline Token
        let inlineIdx = -1;
        for (let j = i + 1; j < tokens.length && tokens[j].type !== 'list_item_close'; j++) {
          if (tokens[j].type === 'inline') {
            inlineIdx = j;
            break;
          }
        }

        if (inlineIdx !== -1) {
          const inlineToken = tokens[inlineIdx];
          const match = inlineToken.content.match(/^\[([ xX])\][ \t]*/);

          if (match) {
            const isChecked = match[1].toLowerCase() === 'x';

            // 1. 為 <li> 元素注入 task-list-item 樣式類別
            tokens[i].attrJoin('class', 'task-list-item');

            // 2. 剝除行內文字開頭的 [ ] 或 [x] 標記
            inlineToken.content = inlineToken.content.slice(match[0].length);

            // 3. 同步剝除 children 內部第一個 text token 的標記
            if (inlineToken.children && inlineToken.children.length > 0) {
              const firstChild = inlineToken.children[0];
              if (firstChild.type === 'text') {
                const childMatch = firstChild.content.match(/^\[([ xX])\][ \t]*/);
                if (childMatch) {
                  firstChild.content = firstChild.content.slice(childMatch[0].length);
                }
              }
            }

            // 4. 建立 Checkbox 元素並置於 inline children 最前端
            const checkboxToken = new state.Token('html_inline', '', 0);
            checkboxToken.content = `<input type="checkbox" class="task-list-item-checkbox"${isChecked ? ' checked' : ''} disabled> `;

            if (!inlineToken.children) {
              inlineToken.children = [];
            }
            inlineToken.children.unshift(checkboxToken);
          }
        }
      }
    }
    return true;
  });
}

/**
 * 自行開發之 LaTeX 數學公式零外部相依 AST 解析外掛（相容 CommonMark / GFM 規範）。
 *
 * 支援：
 * 1. 行內公式：`$formula$`（嚴格排除非數學之貨幣數字 `$20 and $30`、前後多餘空格 `$ x $`、跳脫字元 `\$`）。
 * 2. GitHub 風格反引號定界行內公式：`` $`formula`$ `` 與多反引號定界 `` $``formula``$ ``。
 * 3. 獨立展示公式：單行 `$$formula$$` 與跨行多行區塊 `$$\nformula\n$$`（圍欄式 ```` ```math ```` 區塊由 `fence` 規則統一處理）。
 * 4. 輸出包含 `data-math` 屬性之預留位置節點，供 KaTeX 非同步管線接管渲染。
 *
 * @param md MarkdownIt 解析器實例
 */
function mathPlugin(md: MarkdownItType): void {
  // 1. 行內數學式規則 ($...$ 或 $$...$$)
  function mathInline(state: StateInline, silent: boolean): boolean {
    let start = state.pos;
    const max = state.posMax;
    const src = state.src;

    if (src.charCodeAt(start) !== 0x24 /* $ */) {
      return false;
    }

    // 若前一個字元為反斜線（跳脫字元 \$），則不視為公式起始點
    if (start > 0 && src.charCodeAt(start - 1) === 0x5c /* \ */) {
      return false;
    }

    // 優先處理 GitHub 風格反引號定界行內數學公式（$`formula`$ 或 $``formula``$，參見 Issue #22）
    if (start + 1 < max && src.charCodeAt(start + 1) === 0x60 /* ` */) {
      let tickEnd = start + 1;
      while (tickEnd < max && src.charCodeAt(tickEnd) === 0x60) {
        tickEnd++;
      }
      const tickLen = tickEnd - (start + 1);
      const contentStart = tickEnd;

      // 搜尋長度完全一致之閉合反引號序列，且其後方必須緊接 `$`
      let cursor = contentStart;
      while (cursor < max) {
        if (src.charCodeAt(cursor) === 0x60 /* ` */) {
          const closeStart = cursor;
          while (cursor < max && src.charCodeAt(cursor) === 0x60) {
            cursor++;
          }
          if (cursor - closeStart === tickLen) {
            if (cursor < max && src.charCodeAt(cursor) === 0x24 /* $ */) {
              const content = src.slice(contentStart, closeStart).trim();
              if (!content) {
                return false;
              }
              if (!silent) {
                const token = state.push('math_inline', 'math', 0);
                token.content = content;
                token.markup = '$' + '`'.repeat(tickLen);
              }
              state.pos = cursor + 1;
              return true;
            }
            // 首個同長度閉合反引號後未緊接 `$`（如 $`100` 元），立即放棄以避免跨段誤判
            return false;
          }
        } else {
          cursor++;
        }
      }
      return false;
    }

    // 檢查是否為行內雙錢字號 $$ 展示公式
    let isDouble = false;
    let delimLen = 1;
    if (start + 1 < max && src.charCodeAt(start + 1) === 0x24) {
      isDouble = true;
      delimLen = 2;
    }

    // 公式起始符號後方不得緊接空白字元（空格、Tab、換行）
    if (start + delimLen >= max || /\s/.test(src.charAt(start + delimLen))) {
      return false;
    }

    let matchStart = start + delimLen;
    let matchEnd = -1;

    while (matchStart < max) {
      const code = src.charCodeAt(matchStart);
      if (code === 0x5c /* \ */) {
        matchStart += 2; // 跳過反斜線跳脫字元
        continue;
      }
      if (code === 0x24 /* $ */) {
        if (isDouble) {
          if (matchStart + 1 < max && src.charCodeAt(matchStart + 1) === 0x24) {
            matchEnd = matchStart;
            break;
          }
        } else {
          matchEnd = matchStart;
          break;
        }
      }
      matchStart++;
    }

    if (matchEnd === -1) {
      return false;
    }

    // 公式結束符號前方不得為空白字元
    if (/\s/.test(src.charAt(matchEnd - 1))) {
      return false;
    }

    const afterEnd = matchEnd + delimLen;
    // 單錢字號防禦：結束符號後方若緊接數字（如 "$20 and $30"），不視為公式結束符號
    if (!isDouble && afterEnd < max && /[0-9]/.test(src.charAt(afterEnd))) {
      return false;
    }

    if (!silent) {
      const content = src.slice(start + delimLen, matchEnd);
      const token = state.push(isDouble ? 'math_block' : 'math_inline', 'math', 0);
      token.content = content;
      token.markup = isDouble ? '$$' : '$';
    }

    state.pos = afterEnd;
    return true;
  }

  // 2. 獨立展示區塊公式規則 ($$\n...\n$$)
  function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];

    if (start + 2 > max) return false;
    if (state.src.charCodeAt(start) !== 0x24 || state.src.charCodeAt(start + 1) !== 0x24) {
      return false;
    }

    const lineText = state.src.slice(start, max);
    // 檢查是否為單行閉合之區塊公式（如 $$ x = 1 $$）
    const closeIdx = lineText.indexOf('$$', 2);
    if (closeIdx !== -1) {
      if (silent) return true;
      const content = lineText.slice(2, closeIdx).trim();
      const token = state.push('math_block', 'math', 0);
      token.block = true;
      token.content = content;
      token.map = [startLine, startLine + 1];
      token.markup = '$$';
      state.line = startLine + 1;
      return true;
    }

    // 跨行多行區塊公式：搜尋閉合之 $$ 行
    let nextLine = startLine + 1;
    let haveEndMarker = false;
    for (; nextLine < endLine; nextLine++) {
      const lStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lMax = state.eMarks[nextLine];
      const curLine = state.src.slice(lStart, lMax).trim();
      if (curLine.startsWith('$$')) {
        haveEndMarker = true;
        break;
      }
    }

    if (!haveEndMarker) return false;
    if (silent) return true;

    const lines: string[] = [];
    const firstLine = state.src.slice(start + 2, max).trim();
    if (firstLine) lines.push(firstLine);
    for (let i = startLine + 1; i < nextLine; i++) {
      lines.push(state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]));
    }

    const token = state.push('math_block', 'math', 0);
    token.block = true;
    token.content = lines.join('\n').trim();
    token.map = [startLine, nextLine + 1];
    token.markup = '$$';

    state.line = nextLine + 1;
    return true;
  }

  md.inline.ruler.before('escape', 'math_inline', mathInline);
  md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

  // 渲染器自訂輸出規則：產生供 KaTeX 動態非同步渲染引擎接管之節點
  md.renderer.rules.math_inline = (tokens, idx) => {
    const rawContent = tokens[idx].content;
    const escaped = encodeURIComponent(rawContent);
    return `<span class="katex-math" data-math="${escaped}">${escapeHtml(rawContent)}</span>`;
  };

  md.renderer.rules.math_block = (tokens, idx) => {
    return renderMathBlockHtml(tokens[idx].content);
  };
}

/**
 * 常見英文與符號單位清單（依字元長度降冪排列以防短前綴搶配，區分大小寫）。
 */
const EN_NUMBER_UNITS = [
  'Tbps', 'Gbps', 'Mbps', 'kbps', 'Kbps', 'mins', 'vmin', 'vmax',
  'bps', 'PiB', 'TiB', 'GiB', 'MiB', 'KiB', 'hrs', 'min', 'sec',
  'dvh', 'svh', 'lvh', 'dvw', 'svw', 'lvw', 'rem', 'dpi', 'ppi',
  'THz', 'GHz', 'MHz', 'kHz', 'fps', 'FPS', 'rpm', 'RPM', 'kWh', 'mAh', 'dBm',
  'PB', 'TB', 'GB', 'MB', 'KB', 'hr', 'ms', 'μs', 'ns', 'em', 'px', 'pt', 'pc',
  'ic', 'ch', 'vw', 'vh', 'Hz', 'km', 'cm', 'mm', 'μm', 'nm', 'kg', 'mg', 'μg',
  'mL', 'ml', '°C', '°F', 'Wh', 'kW', 'mW', 'Ah', 'kV', 'mV', 'mA', 'dB',
  'B', 's', 'm', 'g', 'L', '℃', '℉',
].join('|');

/**
 * 常見中文度量單位與量詞清單（多字詞優先排列以確保完整比對）。
 */
const ZH_NUMBER_UNITS = [
  '位元組',
  '小時', '分鐘', '毫秒', '微秒', '奈秒', '公里', '公尺', '公分', '公釐', '毫米',
  '公斤', '公克', '公升', '毫升', '位元', '字元', '像素',
  '年', '月', '週', '日', '天', '秒', '個', '筆', '項', '頁', '元', '倍',
  '萬', '億', '兆', '種', '次', '位', '名', '台', '臺', '張', '篇', '段',
  '行', '列', '欄', '字', '組', '套', '件', '款', '點', '處', '層', '折',
  '歲', '度',
].join('|');

/**
 * 數值與單位不換行空格比對樣式。
 *
 * 優先完整匹配並跳過純文字中之 URL 片段；數值左側阻擋英數、斜線、底線、連字號與點號等前綴，
 * 避免誤傷型號代碼（如 MP3 個別音軌、UTF-8 個字元）與版號（如 1.3.8 項）；
 * 中間僅比對單一普通半形空格（\x20），絕不吞併換行或連續對齊空白。
 */
const NUMBER_UNIT_NBSP_REGEX = new RegExp(
  `(?:https?:\\/\\/|ftp:\\/\\/|www\\.)\\S+|(?<![A-Za-z0-9/_#@.=+-])([+-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?(?:[~～\\-–—](?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)?) ((?:${EN_NUMBER_UNITS})(?![A-Za-z0-9_])|(?:${ZH_NUMBER_UNITS}))`,
  'g'
);

/**
 * 將純文字片段中「數值 + 單一半形空格 + 常見單位」之間的一般空格替換為不換行空格（\u00A0）。
 *
 * @param text 欲處理之純文字節點內容
 * @returns 替換完成之純文字字串
 */
function bindNumberUnitNbsp(text: string): string {
  return text.replace(NUMBER_UNIT_NBSP_REGEX, (match, num?: string, unit?: string) => {
    if (!num || !unit) {
      return match;
    }
    return `${num}\u00A0${unit}`;
  });
}

/**
 * 自行開發之數值與單位不換行排版外掛（零外部相依）。
 *
 * 掛載於 Core 規則之 `inline` 階段後方，僅掃描 `inline` Token 內的純 `text` 子節點，
 * 嚴格跳過 `code_inline`、`math_inline`、`html_inline`、`fence`、連結 `href`、自動連結與
 * 原始行內 HTML `<code>` / `<kbd>` / `<samp>` / `<pre>` 區段。
 *
 * @param md MarkdownIt 解析器實例
 */
function typographyPlugin(md: MarkdownItType): void {
  md.core.ruler.after('inline', 'typography_nbsp', (state: StateCore) => {
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) {
        continue;
      }

      let rawCodeDepth = 0;
      let autoLinkDepth = 0;
      const linkStack: boolean[] = [];

      for (const child of token.children) {
        if (child.type === 'html_inline') {
          if (/^<(?:code|kbd|samp|pre)\b(?![^>]*\/>)/i.test(child.content)) {
            rawCodeDepth++;
          } else if (/^<\/(?:code|kbd|samp|pre)\s*>/i.test(child.content)) {
            rawCodeDepth = Math.max(0, rawCodeDepth - 1);
          }
          continue;
        }

        if (child.type === 'link_open') {
          const isAutoLink = child.markup === 'autolink' || child.markup === 'linkify' || child.info === 'auto';
          linkStack.push(isAutoLink);
          if (isAutoLink) {
            autoLinkDepth++;
          }
          continue;
        }

        if (child.type === 'link_close') {
          if (linkStack.pop()) {
            autoLinkDepth = Math.max(0, autoLinkDepth - 1);
          }
          continue;
        }

        if (child.type === 'text' && rawCodeDepth === 0 && autoLinkDepth === 0) {
          child.content = bindNumberUnitNbsp(child.content);
        }
      }
    }
    return true;
  });
}

/**
 * 初始化 markdown-it 解析器實例。
 *
 * 設定 GFM 自動連結、排版符號取代、軟換行支援，
 * 載入自行開發之 GFM Alerts 與 Tasklists AST 外掛，
 * 並整合 Highlight.js 程式碼著色與 Mermaid 圖表預留位置標籤生成。
 */
const md: MarkdownItType = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: true,
  breaks: true,
  highlight(str: string, lang: string): string {
    const cleanLang = lang ? lang.trim() : '';
    if (!cleanLang) {
      return `<pre class="hljs"><code>${escapeHtml(str)}</code></pre>`;
    }

    const safeLang = escapeHtml(cleanLang);

    // 尚未按需載入 Highlight.js 時，輸出與上色版相同之版面結構與純文字內容，並標記待補色屬性
    if (!registeredHljs) {
      return `<pre class="hljs"><code class="language-${safeLang}" data-hljs-lang="${safeLang}">${escapeHtml(str)}</code></pre>`;
    }

    if (registeredHljs.getLanguage(cleanLang)) {
      try {
        return `<pre class="hljs"><code class="language-${safeLang}">${registeredHljs.highlight(str, { language: cleanLang, ignoreIllegals: true }).value}</code></pre>`;
      } catch {
        // 若著色過程發生解析錯誤，降級為純文字逸出處理
      }
    }

    // 不支援之未知語言或著色異常降級輸出：不標記 data-hljs-lang，避免後續編輯重複觸發載入
    return `<pre class="hljs"><code class="language-${safeLang}">${escapeHtml(str)}</code></pre>`;
  },
});

// 攔截 mermaid 語法區塊，生成具備 data-raw 屬性之預留位置節點供非同步渲染引擎接管
const defaultFenceRenderer: RendererRule = md.renderer.rules.fence || function (tokens, idx, options, _env, self) {
  return self.renderToken(tokens, idx, options);
};

md.renderer.rules.fence = function (tokens, idx, options, env, self) {
  const token = tokens[idx];
  const info = token.info ? token.info.trim() : '';
  const lang = info ? info.split(/\s+/)[0].toLowerCase() : '';
  if (lang === 'mermaid') {
    const rawContent = token.content.trim();
    const escaped = encodeURIComponent(rawContent);
    return `<div class="mermaid-wrapper"><div class="mermaid-diagram" data-raw="${escaped}">${escapeHtml(rawContent)}</div></div>\n`;
  }
  if (lang === 'math') {
    return renderMathBlockHtml(token.content.trim());
  }
  return defaultFenceRenderer(tokens, idx, options, env, self);
};

// 為 GFM 表格外層包裹無障礙可捲動容器 .table-wrapper，兼顧純正 display: table 欄寬分配、圓角外框與鍵盤水平捲動
md.renderer.rules.table_open = function () {
  return '<div class="table-wrapper" tabindex="0" role="region" aria-label="資料表格"><table>\n';
};

md.renderer.rules.table_close = function () {
  return '</table></div>\n';
};

// 載入自行開發之 GFM Alerts、Tasklist、LaTeX 數學公式與數值單位不換行排版 AST 外掛
md.use(gfmAlertsPlugin);
md.use(gfmTasklistsPlugin);
md.use(mathPlugin);
md.use(typographyPlugin);

/**
 * 取得 DOMPurify 消毒器實例，相容於瀏覽器原生環境與 Node/JSDOM 單元測試環境。
 *
 * @returns 具備 sanitize 方法之 DOMPurify 實例
 */
function getDOMPurify() {
  if (typeof (DOMPurify as any).sanitize === 'function') {
    return DOMPurify;
  }
  if (typeof (DOMPurify as any) === 'function' && typeof window !== 'undefined') {
    return (DOMPurify as any)(window);
  }
  return DOMPurify;
}

/**
 * 將 Markdown 文字字串解析並轉換為經過 DOMPurify 安全消毒之 HTML。
 *
 * 消毒設定啟用完整 SVG/Filter Profile 與白名單，確保 Mermaid 向量圖表、
 * GFM Tasklist 核取方塊、GitHub 警示卡片與 LaTeX 數學公式節點可完整安全呈現且徹底防禦 XSS 攻擊。
 *
 * @param markdown 原始輸入 Markdown 字串
 * @returns 消毒完畢之 HTML 字串
 */
export function renderMarkdownToHtml(markdown: string): string {
  const rawHtml = md.render(markdown);

  const purify = getDOMPurify();

  // 透過 DOMPurify 進行嚴格 XSS 防禦過濾，保留 Mermaid SVG 與 GFM 特性標籤屬性
  return purify.sanitize(rawHtml, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: [
      'svg',
      'g',
      'path',
      'rect',
      'circle',
      'line',
      'polyline',
      'polygon',
      'text',
      'tspan',
      'foreignObject',
      'defs',
      'marker',
      'use',
      'clipPath',
      'style',
      'filter',
      'feDropShadow',
      'feGaussianBlur',
      'input',
      'math',
      'semantics',
      'annotation',
      'mrow',
      'mi',
      'mo',
      'mn',
      'mfrac',
      'msup',
      'msub',
      'msqrt',
    ],
    ADD_ATTR: [
      'viewBox',
      'width',
      'height',
      'fill',
      'stroke',
      'stroke-width',
      'stroke-linecap',
      'stroke-linejoin',
      'd',
      'x',
      'y',
      'x1',
      'y1',
      'x2',
      'y2',
      'cx',
      'cy',
      'r',
      'rx',
      'ry',
      'points',
      'data-raw',
      'data-math',
      'data-hljs-lang',
      'transform',
      'clip-path',
      'marker-start',
      'marker-mid',
      'marker-end',
      'filter',
      'id',
      'class',
      'style',
      'xmlns',
      'xmlns:xlink',
      'xlink:href',
      'href',
      'type',
      'checked',
      'disabled',
      'tabindex',
      'role',
      'aria-label',
      'aria-hidden',
    ],
  });
}

