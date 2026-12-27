/**
 * Markdown 排版自動修正引擎。
 *
 * 專門用於偵測並修復自 LLM（如 Gemini、ChatGPT 等）複製內容時常見的格式缺陷，
 * 包括零寬字元、粗體符號未閉合、表格斷裂、缺少管線字元、缺少標題空格以及清單語法錯誤。
 */

/**
 * 自動修正執行結果介面。
 */
export interface FixResult {
  /** 修正後的 Markdown 文字內容 */
  formatted: string;
  /** 內容是否發生變更 */
  changed: boolean;
  /** 已執行的修復項目摘要清單 */
  fixesSummary: string[];
}

/**
 * 單行行內程式碼區段（Inline Code Span）位置與內容介面。
 */
interface InlineCodeSpan {
  /** 區段於該行之起始索引（含開啟反引號） */
  start: number;
  /** 區段於該行之結束索引（不含，即閉合反引號後一字元） */
  end: number;
  /** 開啟與閉合之極大連續反引號字串 */
  ticks: string;
  /** 反引號內部之原始程式碼內容 */
  inner: string;
  /** 含首尾反引號之完整原始片段 */
  raw: string;
}

/**
 * 多行圍欄程式碼區塊遮罩結果介面。
 */
interface FencedCodeMaskResult {
  /** 已將圍欄程式碼區塊替換為佔位符之文字內容 */
  maskedText: string;
  /** 依序儲存之原始圍欄程式碼區塊文字陣列 */
  blocks: string[];
  /** 若文末存在未閉合之圍欄程式碼區塊，為其對應之最小閉合標記字串（如 ``` 或 ~~~）；否則為 null */
  unclosedFence: string | null;
}

/**
 * 依 CommonMark §6.1（Code spans）掃描單行內所有行內程式碼區段。
 *
 * 開啟與閉合標記皆必須為完整連續的極大反引號序列（Maximal Backtick String）且長度相等，
 * 避免如 `` ` ``` ` `` 在遇到內層反引號時提前誤閉合並吞噬後續表格管線 `|`。
 * 區段外側之反斜線逸出（CommonMark §2.4）會跳過下一個字元，防止 `` \` `` 誤開程式碼區段；
 * 區段內部之反斜線則視為純字面字元，確保 `` `C:\` `` 與 `` `\uFEFF` `` 正常閉合。
 * 時間複雜度為 O(N)，無正則回溯風險。
 *
 * @param line 待掃描之單行文字
 * @returns 行內程式碼區段陣列（依出現順序排列）
 */
function scanInlineCodeSpansInLine(line: string): InlineCodeSpan[] {
  if (!line.includes('`')) return [];

  // 預先建立各長度極大反引號序列之最後出現起始索引，避免無閉合標記時反覆掃描
  const lastRuns: Record<number, number> = {};
  let scanPos = 0;
  while ((scanPos = line.indexOf('`', scanPos)) !== -1) {
    const runStart = scanPos;
    while (scanPos < line.length && line.charCodeAt(scanPos) === 96) {
      scanPos++;
    }
    lastRuns[scanPos - runStart] = runStart;
  }

  const spans: InlineCodeSpan[] = [];
  let pos = 0;
  while (pos < line.length) {
    const ch = line.charCodeAt(pos);
    // 區段外遇到反斜線時，依 CommonMark §2.4 跳過下一個被逸出字元
    if (ch === 92) {
      pos += 2;
      continue;
    }
    if (ch !== 96) {
      pos++;
      continue;
    }

    const start = pos;
    while (pos < line.length && line.charCodeAt(pos) === 96) {
      pos++;
    }
    const openerLength = pos - start;

    let matched = false;
    if ((lastRuns[openerLength] ?? -1) >= pos) {
      let matchEnd = pos;
      let matchStart: number;
      while ((matchStart = line.indexOf('`', matchEnd)) !== -1) {
        matchEnd = matchStart + 1;
        while (matchEnd < line.length && line.charCodeAt(matchEnd) === 96) {
          matchEnd++;
        }
        if (matchEnd - matchStart === openerLength) {
          spans.push({
            start,
            end: matchEnd,
            ticks: line.slice(start, pos),
            inner: line.slice(pos, matchStart),
            raw: line.slice(start, matchEnd),
          });
          pos = matchEnd;
          matched = true;
          break;
        }
      }
    }

    // 找不到同長度閉合序列時，pos 已位於此極大反引號序列末端，直接向後掃描絕不回溯拆短
    if (!matched) {
      continue;
    }
  }

  return spans;
}

/**
 * 依據 CommonMark §6.1 規則替換單行內所有行內程式碼區段，其餘文字原樣保留。
 *
 * @param line 待處理之單行文字
 * @param replacer 針對每個行內程式碼區段回傳替換字串之回呼函式
 * @returns 替換完成之單行文字
 */
function replaceInlineCodeSpansInLine(line: string, replacer: (span: InlineCodeSpan) => string): string {
  const spans = scanInlineCodeSpansInLine(line);
  if (spans.length === 0) return line;

  let result = '';
  let cursor = 0;
  for (const span of spans) {
    result += line.slice(cursor, span.start) + replacer(span);
    cursor = span.end;
  }
  result += line.slice(cursor);
  return result;
}

/**
 * 依 CommonMark §4.5（Fenced code blocks）逐行掃描並遮罩多行圍欄程式碼區塊。
 *
 * 僅將位於行首（允許前導空白）之連續反引號（且資訊字串不含反引號）或波浪號行視為圍欄起點，
 * 避免段落或表格行內的 `` ` ``` ` `` 與 ```` ```` ``` ```` ```` 被跨行誤判為圍欄區塊。
 * 處於圍欄內時，僅相同圍欄字元、長度大於等於開啟長度且行尾僅含空白者才視為閉合。
 *
 * @param text 已標準化為 LF 換行之 Markdown 文字內容
 * @returns 包含遮罩後文字、原始區塊清單與未閉合圍欄標記之結果物件
 */
function maskFencedCodeBlocks(text: string): FencedCodeMaskResult {
  const lines = text.split('\n');
  const blocks: string[] = [];
  const outputLines: string[] = [];
  let openFence: { char: '`' | '~'; length: number; startLine: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (openFence === null) {
      // 反引號圍欄開啟條件（CommonMark §4.5）：資訊字串不可含有反引號字元
      const backtickOpen = line.match(/^[ \t]*(`{3,})([^`]*)$/);
      if (backtickOpen) {
        openFence = { char: '`', length: backtickOpen[1].length, startLine: i };
        continue;
      }
      const tildeOpen = line.match(/^[ \t]*(~{3,})(.*)$/);
      if (tildeOpen) {
        openFence = { char: '~', length: tildeOpen[1].length, startLine: i };
        continue;
      }
      outputLines.push(line);
      continue;
    }

    // 圍欄內閉合檢查：必須為同字元、長度 >= 開啟長度且後方僅含空白
    const closePattern = openFence.char === '`' ? /^[ \t]*(`{3,})[ \t]*$/ : /^[ \t]*(~{3,})[ \t]*$/;
    const closeMatch = line.match(closePattern);
    if (closeMatch && closeMatch[1].length >= openFence.length) {
      blocks.push(lines.slice(openFence.startLine, i + 1).join('\n'));
      outputLines.push(`\x00FENCED_${blocks.length - 1}\x00`);
      openFence = null;
    }
  }

  let unclosedFence: string | null = null;
  if (openFence !== null) {
    blocks.push(lines.slice(openFence.startLine).join('\n'));
    outputLines.push(`\x00FENCED_${blocks.length - 1}\x00`);
    unclosedFence = openFence.char.repeat(openFence.length);
  }

  return {
    maskedText: outputLines.join('\n'),
    blocks,
    unclosedFence,
  };
}

/**
 * 還原由 `maskFencedCodeBlocks` 遮罩之多行圍欄程式碼區塊。
 *
 * 使用回呼函式進行取代，避免原始程式碼內容中的 `$1`、`${...}` 觸發 `String.replace` 特殊取代規則。
 *
 * @param maskedText 含 `\x00FENCED_<idx>\x00` 佔位符之文字
 * @param blocks 原始圍欄程式碼區塊陣列
 * @returns 還原後之文字內容
 */
function restoreFencedCodeBlocks(maskedText: string, blocks: string[]): string {
  if (blocks.length === 0) return maskedText;
  return maskedText.replace(/\x00FENCED_(\d+)\x00/g, (_, idx: string) => blocks[parseInt(idx, 10)]);
}

/**
 * 依 CommonMark §4.5 與 §6.1 同時遮罩多行圍欄程式碼區塊與單行行內程式碼。
 *
 * 還原時會先還原行內程式碼佔位符，再還原圍欄區塊佔位符。
 *
 * @param text 待遮罩之 Markdown 文字內容
 * @returns 遮罩後文字與還原函式
 */
function maskCodeBlocksAndInlineCode(text: string): { maskedText: string; restore: (input: string) => string } {
  const { maskedText: fencedMasked, blocks } = maskFencedCodeBlocks(text);
  const inlineSpans: string[] = [];
  const fullyMasked = fencedMasked
    .split('\n')
    .map((line) =>
      replaceInlineCodeSpansInLine(line, (span) => {
        inlineSpans.push(span.raw);
        return `\x00INLINE_${inlineSpans.length - 1}\x00`;
      })
    )
    .join('\n');

  return {
    maskedText: fullyMasked,
    restore: (input: string): string => {
      const withInline =
        inlineSpans.length === 0
          ? input
          : input.replace(/\x00INLINE_(\d+)\x00/g, (_, idx: string) => inlineSpans[parseInt(idx, 10)]);
      return restoreFencedCodeBlocks(withInline, blocks);
    },
  };
}

/**
 * 執行 Markdown 內容自動排版與格式修復。
 *
 * 依序進行行尾換行標準化、清除隱形零寬字元、修復粗體標記、拼接修補斷裂表格、
 * 校正標題與清單空格、補齊未閉合程式碼區塊以及壓縮多餘連續空行。
 *
 * @param rawText 原始輸入 Markdown 字串
 * @returns 包含修復後文字與修復摘要之結果物件
 */
export function fixMarkdownFormatting(rawText: string): FixResult {
  const fixes: string[] = [];
  let text = rawText;

  // 1. 標準化行尾換行字元（CRLF / CR 轉為 LF）
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // 2. 清除隱形零寬字元（\u200B ~ \u2060）並將不換行空格取代為標準空格
  const beforeCharClean = text;
  text = text
    .replace(/[\u200B\u200C\u200D\uFEFF\u2060]/g, '') // 清除零寬空格與格式控制字元
    .replace(/[\u00A0\u202F]/g, ' '); // 將 Non-breaking Space 轉換為標準半形空格
  if (text !== beforeCharClean) {
    fixes.push('清除隱形零寬字元與非標準空格');
  }

  // 2.1 修正自 Gemini 等複製產生之雙重嵌套超連結（例如：[[文字](URL)](URL) 轉為 [文字](URL)）
  const beforeLinks = text;
  text = fixGeminiDoubleLinks(text);
  if (text !== beforeLinks) {
    fixes.push('修復雙重嵌套超連結');
  }

  // 2.2 修正 AI 複製之 LaTeX 數學與比較符號（例如：$\le$ 轉為 ≤、$\ge$ 轉為 ≥）
  const beforeMath = text;
  text = fixMathSymbols(text);
  if (text !== beforeMath) {
    fixes.push('校正數學與比較符號');
  }

  // 2.3 拆分行內黏合之多個清單項目（處理單行黏合變體）
  const beforeInlinedLists = text;
  text = fixInlinedLists(text);
  if (text !== beforeInlinedLists) {
    fixes.push('拆分行內黏合之清單項目');
  }

  // 2.34 修正自 Gemini 等複製含有行內程式碼之粗體字時，粗體標記錯置於反引號內的問題 (Issue #20)
  const beforeBoldInlineCode = text;
  text = fixMisplacedBoldInlineCode(text);
  if (text !== beforeBoldInlineCode) {
    fixes.push('修正含有行內程式碼之粗體標記錯位');
  }

  // 2.35 修正自 Gemini 等複製含有超連結之粗體字時，粗體閉合標記錯置於連結方括號內的問題 (Issue #18)
  const beforeBoldLinks = text;
  text = fixMisplacedBoldLinks(text);
  if (text !== beforeBoldLinks) {
    fixes.push('修正含有超連結之粗體標記錯位');
  }

  // 2.4 修正父清單冒號後遺失之巢狀子清單縮排 (Issue #17)
  const { result: nestedFixedText, changed: nestedChanged } = fixOrphanedNestedIndentation(text);
  if (nestedChanged) {
    text = nestedFixedText;
    fixes.push('修復遺失縮排之巢狀子清單');
  }

  // 2.5 修正粗體標記格式（去除內側空格、清除空粗體、補齊中英文字界空格）
  const beforeBold = text;
  text = fixBoldFormatting(text);
  if (text !== beforeBold) {
    fixes.push('修正粗體標籤排版與空格問題');
  }

  // 3. 修復 Markdown 表格（拼接中斷行、移除孤立管線字元與內部非預期空行）
  const { result: tableFixedText, fixedCount: tableFixedCount } = repairMarkdownTables(text);
  if (tableFixedCount > 0) {
    text = tableFixedText;
    fixes.push(`修復 ${tableFixedCount} 個破損或中斷的表格區塊`);
  }

  // 4 & 5. 遮罩保護多行程式碼區塊，避免修改程式碼中的 # 註解或 * 運算子/解包語法
  const { maskedText: listCodeMasked, blocks: listCodeBlocks } = maskFencedCodeBlocks(text);
  let processedNoCode = listCodeMasked;

  // 4. 校正標題語法缺少空格（例如：#標題 轉為 # 標題）
  const beforeHeading = processedNoCode;
  processedNoCode = processedNoCode.replace(/^(#{1,6})([^#\s\n])/gm, '$1 $2');
  if (processedNoCode !== beforeHeading) {
    fixes.push('校正標題語法缺失之空格');
  }

  // 5. 校正無序/有序清單與任務核取方塊排版（補齊空格與標準化方括號狀態）
  const beforeList = processedNoCode;
  processedNoCode = processedNoCode
    // 修正 "-項目" 轉為 "- 項目"（若為 "*" 開頭，需排除 "*斜體*" 語法避免誤拆，參見 Issue #19）
    .replace(/^(\s*([-*+]))([^\s\-*+\d].*)$/gm, (fullMatch, prefix: string, marker: string, rest: string) => {
      if (marker === '*' && isStartsWithItalicAsterisk(fullMatch)) {
        return fullMatch;
      }
      return `${prefix} ${rest}`;
    })
    // 修正 "1.項目" 轉為 "1. 項目"
    .replace(/^(\s*\d+\.)([^\s\d])/gm, '$1 $2')
    // 修正任務核取方塊排版（如 "-[]", "-[x]", "- [ ]", "- [x]" 等，補齊空格並標準化方括號狀態，確保冪等性）
    .replace(/^(\s*(?:[-*+]|\d+\.))\s*\[\s*\](?:[ \t]*([^\s\n].*)|[ \t]*$)/gm, (_, prefix, content) => {
      return content ? `${prefix} [ ] ${content}` : `${prefix} [ ]`;
    })
    .replace(/^(\s*(?:[-*+]|\d+\.))\s*\[[xX]\](?:[ \t]*([^\s\n].*)|[ \t]*$)/gm, (_, prefix, content) => {
      return content ? `${prefix} [x] ${content}` : `${prefix} [x]`;
    });
  if (processedNoCode !== beforeList) {
    fixes.push('校正清單與核取方塊排版');
  }

  // 還原程式碼區塊
  text = restoreFencedCodeBlocks(processedNoCode, listCodeBlocks);

  // 6. 檢查程式碼區塊閉合性，若文末存在未閉合圍欄則補齊對應閉合標記
  const { unclosedFence } = maskFencedCodeBlocks(text);
  if (unclosedFence !== null) {
    text = `${text.trimEnd()}\n${unclosedFence}\n`;
    fixes.push('自動補齊未閉合的程式碼區塊 (```)');
  }

  // 7. 將超過 2 行之連續空行壓縮為標準雙空行
  const beforeCompress = text;
  text = text.replace(/\n{3,}/g, '\n\n');
  if (text !== beforeCompress) {
    fixes.push('壓縮過多的連續空白行');
  }

  const changed = text !== rawText;
  return {
    formatted: text,
    changed,
    fixesSummary: fixes,
  };
}

/**
 * 修正自 Gemini 或 LLM 複製內容中出現的雙重嵌套超連結語法缺陷。
 *
 * 將 `[[文字](URL1)](URL2)` 結構自動收斂還原為標準單層超連結 `[文字](URL1)`。
 * 支援內外 URL 完全一致之標準形態，並相容外層為 Google Redirect 跳轉包裝之情境（優先保留內層真實目標網址）。
 * 同時保護多行程式碼區塊（```...```）與行內程式碼（`...`），防止程式碼內容遭誤改。
 *
 * @param text 待處理的文字內容
 * @returns 修正超連結後的文字內容
 */
export function fixGeminiDoubleLinks(text: string): string {
  // 保護多行圍欄程式碼區塊與行內程式碼，避免取代程式碼內容
  const { maskedText: textWithoutCode, restore } = maskCodeBlocksAndInlineCode(text);

  let result = textWithoutCode;

  // 1. 優先處理內外 URL 完全一致之標準 Gemini 雙重超連結：[[文字](URL)](URL) ➔ [文字](URL)
  result = result.replace(/\[\[([^\]\r\n]+)\]\((https?:\/\/[^\s\)\r\n]+)\)\]\(\2\)/g, '[$1]($2)');

  // 2. 相容處理外層為 Google Redirect 包裝或相異之雙重超連結：[[文字](URL1)](URL2) ➔ 優先保留內層真實 URL1
  result = result.replace(/\[\[([^\]\r\n]+)\]\((https?:\/\/[^\s\)\r\n]+)\)\]\((?:https?:\/\/[^\s\)\r\n]+)\)/g, '[$1]($2)');

  // 還原程式碼區塊與行內程式碼
  return restore(result);
}

/**
 * 修正自 Gemini 等 LLM 複製含有行內程式碼（`` `...` ``）之粗體字時，粗體標記 `**` 錯置於反引號內部導致語法破損的問題 (Issue #20)。
 *
 * 常見錯誤樣態：
 * 1. 外層粗體包裹整段文字，結尾粗體 `**` 卻落入最後一個行內程式碼末尾：
 *    `` **絕對不要點選 `Wipe data/factory reset**` `` ➔ `` **絕對不要點選 `Wipe data/factory reset`** ``
 * 2. 外層粗體包裹整段文字，開頭粗體 `**` 卻落入第一個行內程式碼開頭：
 *    `` `**Wipe data/factory reset` 絕對不要點選** `` ➔ `` **`Wipe data/factory reset` 絕對不要點選** ``
 * 3. 單一行內程式碼本身的粗體標記一內一外錯位：
 *    `` **`Apply update from ADB**` `` 或 `` `**Apply update from ADB`** `` ➔ `` **`Apply update from ADB`** ``
 *
 * 演算法說明：
 * - 先遮罩多行圍欄程式碼區塊（```` ```...``` ```` 與 `~~~...~~~`），避免觸碰區塊程式碼。
 * - 逐行解析所有行內反引號片段（`` (`+)([^\r\n]*?)\1 ``），並以等長反引號佔位字串遮罩以保留真實索引與首尾反引號字元。
 * - 擷取行外所有長度為 2 或 3 的有效粗體星號序列，依 CommonMark 強調規則與 CJK 標點容錯判定開合特性並透過堆疊先行配對：
 *   - 若行外所有粗體皆已成對閉合（如合法的 `` **使用 `char**` 陣列** ``、`` **檢查 `src/**` 目錄** ``、`` **傳遞 `**kwargs` 參數** ``），
 *     或行外無任何未配對粗體（如獨立的 `` `char**` ``、`` `**粗體**` ``），則完全不改動行內程式碼。
 *   - 若存在未配對的外層開啟粗體，於其作用區間內尋找最後一個末尾帶有未配對 `**`/`***`（且緊鄰非空白、非 `*` 實質內容）之行內程式碼，將星號移至閉合反引號外側。
 *   - 若存在未配對的外層閉合粗體，於其作用區間內尋找第一個開頭帶有未配對 `**`/`***`（且緊鄰非空白、非 `*` 實質內容）之行內程式碼，將星號移至開啟反引號外側。
 *
 * @param text 待處理的文字內容
 * @returns 修正粗體與行內程式碼邊界後的文字內容
 */
export function fixMisplacedBoldInlineCode(text: string): string {
  // 保護多行圍欄程式碼區塊（```...``` 或 ~~~...~~~）
  const { maskedText: textWithoutFenced, blocks: fencedBlocks } = maskFencedCodeBlocks(text);

  // 輔助函式：計算有效粗體星號序列（長度為 2 或 3；長度 >= 4 為空粗體 **** 不參與配對）
  const countValidBoldRuns = (str: string): number =>
    findAsteriskRuns(str).filter((r) => r.length === 2 || r.length === 3).length;

  const fixedLines = textWithoutFenced.split('\n').map((line) => {
    let currentLine = line;

    for (let pass = 0; pass < 10; pass++) {
      // 收集當前行內所有反引號程式碼片段（依 CommonMark §6.1 極大反引號匹配）
      const spans = scanInlineCodeSpansInLine(currentLine);
      if (spans.length === 0) break;

      // 將行內程式碼替換為等長反引號佔位字串（`aaa...`），維持外部索引與首尾反引號字元一致
      let masked = '';
      let cursor = 0;
      for (const sp of spans) {
        masked += currentLine.slice(cursor, sp.start);
        masked += '`' + 'a'.repeat(Math.max(0, sp.raw.length - 2)) + (sp.raw.length >= 2 ? '`' : '');
        cursor = sp.end;
      }
      masked += currentLine.slice(cursor);

      // 掃描外部所有長度為 2 或 3 之粗體星號序列，判定開合能力
      const runs = findAsteriskRuns(masked)
        .filter((r) => r.length === 2 || r.length === 3)
        .map((r) => {
          const prev = r.index > 0 ? masked[r.index - 1] : '';
          const next = r.index + r.length < masked.length ? masked[r.index + r.length] : '';
          const prevWs = !prev || /\s/.test(prev);
          const nextWs = !next || /\s/.test(next);
          const prevPunct = isUnicodePunctuation(prev);
          const nextPunct = isUnicodePunctuation(next);
          const canOpen =
            !nextWs && (!nextPunct || prevWs || prevPunct || /[`「『【《〈（(“"'\[$]/.test(next));
          const canClose =
            !prevWs && (!prevPunct || nextWs || nextPunct || /[`」』】》〉）)”"'\]$%+]/.test(prev));
          return { ...r, end: r.index + r.length, canOpen, canClose };
        });

      if (runs.length === 0) break;

      // 先以堆疊配對外部已經合法閉合的粗體區間，避免誤傷合法粗體內的程式碼（如 `char**`、`src/**`、`**kwargs`）
      const openStack: number[] = [];
      const pairedIndices = new Set<number>();
      for (let idx = 0; idx < runs.length; idx++) {
        const r = runs[idx];
        if (r.canClose && openStack.length > 0) {
          const openIdx = openStack.pop()!;
          pairedIndices.add(openIdx);
          pairedIndices.add(idx);
        } else if (r.canOpen) {
          openStack.push(idx);
        }
      }

      let mutated = false;
      for (let idx = 0; idx < runs.length; idx++) {
        if (pairedIndices.has(idx)) continue;
        const r = runs[idx];
        const rightBound = idx + 1 < runs.length ? runs[idx + 1].index : currentLine.length;
        const leftBound = idx > 0 ? runs[idx - 1].end : 0;

        // 情況 1：未配對的外層開啟粗體 ➔ 檢查其右側作用區間內最後一個以 `**`/`***` 結尾的行內程式碼
        if (r.canOpen) {
          const trailingCandidates = spans.filter((sp) => {
            if (sp.start < r.end || sp.end > rightBound) return false;
            const trailMatch = sp.inner.match(/^([\s\S]*?\S)(\*{2,3})$/);
            if (!trailMatch) return false;
            const innerRest = trailMatch[1];
            if (innerRest.endsWith('*')) return false;
            return countValidBoldRuns(innerRest) % 2 === 0;
          });
          if (trailingCandidates.length > 0) {
            const target = trailingCandidates[trailingCandidates.length - 1];
            const trailMatch = target.inner.match(/^([\s\S]*?\S)(\*{2,3})$/)!;
            currentLine =
              currentLine.slice(0, target.start) +
              target.ticks +
              trailMatch[1] +
              target.ticks +
              trailMatch[2] +
              currentLine.slice(target.end);
            mutated = true;
            break;
          }
        }

        // 情況 2：未配對的外層閉合粗體 ➔ 檢查其左側作用區間內第一個以 `**`/`***` 開頭的行內程式碼
        if (r.canClose) {
          const leadingCandidates = spans.filter((sp) => {
            if (sp.start < leftBound || sp.end > r.index) return false;
            const leadMatch = sp.inner.match(/^(\*{2,3})(\S[\s\S]*)$/);
            if (!leadMatch) return false;
            const innerRest = leadMatch[2];
            if (innerRest.startsWith('*')) return false;
            return countValidBoldRuns(innerRest) % 2 === 0;
          });
          if (leadingCandidates.length > 0) {
            const target = leadingCandidates[0];
            const leadMatch = target.inner.match(/^(\*{2,3})(\S[\s\S]*)$/)!;
            currentLine =
              currentLine.slice(0, target.start) +
              leadMatch[1] +
              target.ticks +
              leadMatch[2] +
              target.ticks +
              currentLine.slice(target.end);
            mutated = true;
            break;
          }
        }
      }

      if (!mutated) break;
    }

    return currentLine;
  });

  return restoreFencedCodeBlocks(fixedLines.join('\n'), fencedBlocks);
}

/**
 * 修正自 Gemini 等 LLM 複製含有超連結之粗體字時，粗體標記 `**` 錯置於超連結方括號內部導致語法破損的問題 (Issue #18)。
 *
 * 常見錯誤樣態：
 * 1. 外層粗體包裹整段文字，結尾粗體 `**` 卻落入最後一個超連結文字末尾：
 *    `**替代 [Google Keep](URL1)：[Notesnook**](URL2)` ➔ `**替代 [Google Keep](URL1)：[Notesnook](URL2)**`
 * 2. 外層粗體包裹整段文字，開頭粗體 `**` 卻落入第一個超連結文字開頭：
 *    `[**Google Keep](URL1) 替代方案**` ➔ `**[Google Keep](URL1) 替代方案**`
 * 3. 單一超連結本身的粗體標記一內一外錯位：
 *    `[**Notesnook](URL)**` 或 `**[Notesnook**](URL)` ➔ `**[Notesnook](URL)**`
 *
 * 演算法說明：
 * - 保護多行程式碼區塊（```...```）與行內反引號程式碼（`...`）。
 * - 逐行掃描超連結結構 `[linkText](url)`：
 *   - 若 `linkText` 以 `**` 結尾（且內部無成對之開啟 `**`）且 `](url)` 後方並未緊接 `**`，
 *     代表該 `**` 為前方外層開啟之粗體閉合標記錯置於 `]` 內側，自動將其移至 `(url)` 外側：`[linkText](url)**`。
 *   - 若 `linkText` 以 `**` 開頭（且內部無成對之閉合 `**`）且 `[` 前方並未緊接 `**`，
 *     代表該 `**` 為後方外層閉合之粗體開啟標記錯置於 `[` 內側，自動將其移至 `[` 外側：` **[linkText](url)`。
 *
 * @param text 待處理的文字內容
 * @returns 修正粗體超連結邊界後的文字內容
 */
export function fixMisplacedBoldLinks(text: string): string {
  // 保護多行圍欄程式碼區塊與行內程式碼，避免取代程式碼內容
  const { maskedText: textWithoutCode, restore } = maskCodeBlocksAndInlineCode(text);

  // 輔助函式：計算有效粗體星號序列（長度為 2 或 3；長度 >= 4 為空粗體 **** 不參與配對）
  const countValidBoldRuns = (str: string): number =>
    findAsteriskRuns(str).filter((r) => r.length === 2 || r.length === 3).length;

  const lines = textWithoutCode.split('\n');
  const fixedLines = lines.map((line) => {
    let currentLine = line;

    // 使用迴圈處理同一行內可能存在多個錯位粗體超連結之情境（每次狀態更新後重新計算前後星號配對數）
    let changedInPass = true;
    let safetyCounter = 0;
    while (changedInPass && safetyCounter < 10) {
      changedInPass = false;
      safetyCounter++;

      // 情況 1：超連結文字末尾帶有未配對的 `**` 或 `***`，例如 `[Notesnook**](https://affine.pro/)` 或 `[App [v2]**](url)`
      const afterCase1 = currentLine.replace(
        /\[((?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])*?)(\*{2,3})([ \t]*)\]\(((?:[^()\s\r\n]+|\([^()\s\r\n]*\))+(?:\s+"[^"\r\n]*")?)\)/g,
        (fullMatch, innerText: string, stars: string, trailingSpace: string, urlPart: string, offset: number, wholeLine: string) => {
          // 檢查 innerText 內部已有的有效粗體星號數量：若為奇數個，代表末尾的星號是為了閉合 innerText 內部的粗體（如 `[**完整粗體**](url)`），屬於合法內部粗體，不搬移
          if (countValidBoldRuns(innerText) % 2 === 1) {
            return fullMatch;
          }
          // 檢查該超連結之前的文字是否含有奇數個有效粗體星號（即存在等待閉合的外層開啟粗體）
          const beforeLink = wholeLine.slice(0, offset);
          if (countValidBoldRuns(beforeLink) % 2 === 1) {
            changedInPass = true;
            return `[${innerText}${trailingSpace}](${urlPart})${stars}`;
          }
          return fullMatch;
        }
      );
      currentLine = afterCase1;

      // 情況 2：超連結文字開頭帶有未配對的 `**` 或 `***`，例如 `[**Google Keep](url) 替代方案**` 或 `[**App [v2]](url) 替代方案**`
      const afterCase2 = currentLine.replace(
        /\[([ \t]*)(\*{2,3})((?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])*?)\]\(((?:[^()\s\r\n]+|\([^()\s\r\n]*\))+(?:\s+"[^"\r\n]*")?)\)/g,
        (fullMatch, leadingSpace: string, stars: string, innerText: string, urlPart: string, offset: number, wholeLine: string) => {
          // 檢查 innerText 內部已有的有效粗體星號數量：若為奇數個，代表開頭的星號在 innerText 內部已有配對閉合（如 `[**局部粗體** 文字](url)`），不搬移
          if (countValidBoldRuns(innerText) % 2 === 1) {
            return fullMatch;
          }
          // 檢查該超連結之後的文字是否含有奇數個有效粗體星號（即存在等待配對的外層閉合粗體）
          const afterLink = wholeLine.slice(offset + fullMatch.length);
          if (countValidBoldRuns(afterLink) % 2 === 1) {
            changedInPass = true;
            return `${stars}[${leadingSpace}${innerText}](${urlPart})`;
          }
          return fullMatch;
        }
      );
      currentLine = afterCase2;
    }

    return currentLine;
  });

  // 還原程式碼區塊與行內程式碼
  return restore(fixedLines.join('\n'));
}

/**
 * 修正因自 LLM（如 Gemini）複製而黏合在同一行內之多個清單項目。
 *
 * 偵測在句子結束標點（。！？.!?）、粗體閉合（**）或冒號（:：）後方，
 * 緊接半形空格與清單標記（如 ` * **標題**` 或 ` - **標題**`）之情境，並精準插入換行符號。
 * 同時保護程式碼區塊並跳過表格行與標題行，避免誤傷正常文章或程式碼。
 *
 * @param text 待處理的文字內容
 * @returns 拆分換行後之文字內容
 */
export function fixInlinedLists(text: string): string {
  // 保護多行圍欄程式碼區塊與行內程式碼
  const { maskedText: textWithoutCode, restore } = maskCodeBlocksAndInlineCode(text);

  const lines = textWithoutCode.split('\n');
  const resultLines: string[] = [];

  for (const line of lines) {
    // 排除表格行
    if (line.includes('|') && isPotentialTableRow(line)) {
      resultLines.push(line);
      continue;
    }

    // 排除標題行
    if (/^#{1,6}\s+/.test(line)) {
      resultLines.push(line);
      continue;
    }

    // 搜尋行內黏合清單切入點：
    // 前綴：標點符號 [。！？\.\?!]、粗體結束 \*\*、或冒號 [:：]
    // 間隔：[ \t]+
    // 後綴：[*+-]\s+\*\* 或 \d+\.\s+\*\* 或 [*+-]\s+\[[ xX]?\]
    const splitRegex = /(?<=[。！？\.\?!:：]|\*\*)[ \t]+(?=[*+-]\s+\*\*|\d+\.\s+\*\*|[*+-]\s+\[[ xX]?\])/g;
    if (splitRegex.test(line)) {
      const parts = line.split(splitRegex);
      resultLines.push(...parts);
    } else {
      resultLines.push(line);
    }
  }

  return restore(resultLines.join('\n'));
}

/**
 * 解析後之 Markdown 清單行結構資訊介面。
 */
interface ParsedListLine {
  /** 前導空白縮排欄寬（Tab 以 4 格計） */
  indent: number;
  /** 若為有序清單則為其整數序號，無序清單為 null */
  orderNumber: number | null;
  /** 此行若作為父清單項，子清單依 CommonMark §5.2 所需之最小縮排空格數 */
  requiredChildIndent: number;
  /** 是否具備父清單特徵（冒號結尾或整行純粗體標題） */
  isParentCandidate: boolean;
}

/**
 * 作用中之巢狀父清單群組狀態介面。
 */
interface ActiveParentGroup {
  /** 子項目應對齊之最小縮排空格數 */
  childIndent: number;
  /** 父項目若為有序清單，記錄其數字序號；無序清單為 null */
  parentOrderNumber: number | null;
  /** 目前群組已收納之子清單類型（尚未收納時為 null） */
  childListKind: 'unordered' | 'ordered' | null;
}

/**
 * 解析單行文字是否為 Markdown 清單項目，並依 CommonMark §5.2 計算其子清單最小縮排欄寬。
 *
 * 計算規則：
 * - 先排除水平分隔線（如 `* * *`、`- - -`、`___`），避免誤判為清單項目。
 * - 無序清單（`* `、`- `、`+ `）：`marker.length(1) + postSpaces(1) = 2`。
 * - 單數有序清單（`1. ` ~ `9. `、`1) ` ~ `9) `）：`marker.length(2) + postSpaces(1) = 3`。
 * - 雙位數有序清單（`10. ` ~ `99. `）：`marker.length(3) + postSpaces(1) = 4`。
 * - 標記後空白欄寬超過 4 格或內容為空時，依 CommonMark §5.2 取 1 格計。
 *
 * @param line 待解析之單行文字
 * @returns 清單行結構資訊；若非清單行則回傳 null
 */
function parseListLine(line: string): ParsedListLine | null {
  // 排除 CommonMark §4.1 水平分隔線，避免 `* * *` 或 `- - -` 被誤判為無序清單
  if (/^[ \t]*(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/.test(line)) {
    return null;
  }

  const match = line.match(/^([ \t]*)([*+-]|\d+[.)])([ \t]+)(.*)$/);
  if (!match) return null;

  const indent = match[1].replace(/\t/g, '    ').length;
  const marker = match[2];
  const postWs = match[3];
  const content = match[4];

  const orderMatch = marker.match(/^(\d+)[.)]$/);
  const orderNumber = orderMatch ? parseInt(orderMatch[1], 10) : null;

  const postSpaceCols = postWs.replace(/\t/g, '    ').length;
  const trimmedContent = content.trim();
  const effectivePostSpaces = trimmedContent.length === 0 || postSpaceCols > 4 ? 1 : postSpaceCols;
  const requiredChildIndent = indent + marker.length + effectivePostSpaces;

  const endsWithColon = trimmedContent.length > 0 && /[:：]$/.test(trimmedContent);
  const maskedContent = replaceInlineCodeSpansInLine(trimmedContent, (sp) => 'a'.repeat(sp.raw.length));
  const isPureBold =
    maskedContent.startsWith('**') &&
    maskedContent.endsWith('**') &&
    maskedContent.length > 4 &&
    maskedContent.slice(2, -2).trim().length > 0 &&
    maskedContent.slice(2, -2).indexOf('**') === -1;

  return {
    indent,
    orderNumber,
    requiredChildIndent,
    isParentCandidate: endsWithColon || isPureBold,
  };
}

/**
 * 修正因自 LLM（如 Gemini）複製而遺失或不足之巢狀子清單縮排 (Issue #17)。
 *
 * 支援以下兩種常見之父清單項目特徵推導，並依 CommonMark §5.2 父項標記寬度動態計算子清單最小縮排空格數：
 * - 無序父項（`* `、`- `、`+ `）：補齊 2 格半形空格（`'  '`）。
 * - 單數有序父項（`1. ` ~ `9. `、`1) ` ~ `9) `）：補齊 3 格半形空格（`'   '`）。
 * - 雙位數有序父項（`10. ` ~ `99. `）：補齊 4 格半形空格（`'    '`）。
 *
 * 支援的父項目特徵：
 * 1. 冒號結尾父項：清單項以半形或全形冒號（`:` 或 `：`）結尾且外側無後續內文。
 * 2. 純粗體標題父項：清單項除標記外整行皆為純粗體（`* **標題**` 或 `1. **標題**`），且下方緊鄰非純粗體之詳細內容項目。
 *
 * 具備以下防護機制：
 * 1. 連續子項目群組維護：不因子項目本身以句號（。）結尾而提前中斷群組。
 * 2. 遇新父項目重置：若當前行亦為父項目（冒號結尾或整行純粗體），維持同級第一層，不被誤縮排。
 * 3. 外層有序清單同級續號防護：無空行間隔時，有序父項下方若子清單已為無序項目或出現非 `1` 起始之有序標記，視為回到外層 `<ol>` 同級項目而不誤縮排。
 * 4. 平行純粗體清單防護：連續出現之純粗體清單項（如 `* **蘋果**\n* **香蕉**`）視為平行同級項目，不觸發縮排。
 * 5. Lazy Continuation 與分隔線保護：非清單行（普通文字延續行、空行、標題、水平分隔線）立即退出群組。
 * 6. 表格與程式碼隔離：遮罩多行反引號與波浪號圍欄程式碼區塊，遇表格行自動略過。
 * 7. 嚴格冪等與縮排不足補正：已達 `>= childIndent` 者直接跳過並保留既有深層巢狀結構；若縮排小於父項所需寬度（如 `1.` 下僅有 2 格），則正規化補正至 `childIndent`。
 *
 * @param text 已正規化換行之 Markdown 文字
 * @returns 包含修正後文字與變更狀態之物件
 */
export function fixOrphanedNestedIndentation(text: string): { result: string; changed: boolean } {
  // 保護多行圍欄程式碼區塊（```...``` 或 ~~~...~~~），避免修改程式碼中的冒號與縮排
  const { maskedText: textWithoutCode, blocks: codeBlocks } = maskFencedCodeBlocks(text);

  const lines = textWithoutCode.split('\n');
  let changed = false;
  let group: ActiveParentGroup | null = null;

  for (let i = 0; i < lines.length; i++) {
    const curr = lines[i];

    // 排除表格行（若目前行包含管線且符合表格特徵，不進行清單縮排推導）
    if (curr.includes('|') && isPotentialTableRow(curr)) {
      group = null;
      continue;
    }

    // 1. 解析目前行是否為合法之 Markdown 清單項目（無序或有序，已排除水平分隔線）
    const item = parseListLine(curr);
    if (!item) {
      // 非清單行（包括普通文字、Lazy Continuation 段落行、空行、標題、水平分隔線等）立即中斷子清單群組
      group = null;
      continue;
    }

    // 2. 冪等性與既有深層巢狀守衛：縮排已滿足當前父項所需寬度時直接跳過並記錄子清單類型
    if (group !== null && item.indent >= group.childIndent) {
      group.childListKind ??= item.orderNumber !== null ? 'ordered' : 'unordered';
      continue;
    }

    // 無作用中之觸發型父項時，既有縮排 >= 2 格之子清單直接略過
    if (group === null && item.indent >= 2) {
      continue;
    }

    // 3. 頂層清單項目同級切換判定
    if (item.indent === 0) {
      // 若為冒號結尾或整行純粗體標題，作為新頂層父項目開啟群組
      if (item.isParentCandidate) {
        group = {
          childIndent: item.requiredChildIndent,
          parentOrderNumber: item.orderNumber,
          childListKind: null,
        };
        continue;
      }

      // 外層有序清單同級續號防護：子清單已為無序項目或尚無子項且序號不為 1 時，視為回到外層 <ol>
      const isReturningToOuterOrderedList =
        group !== null &&
        group.parentOrderNumber !== null &&
        item.orderNumber !== null &&
        (group.childListKind === 'unordered' || (group.childListKind === null && item.orderNumber !== 1));
      if (isReturningToOuterOrderedList) {
        group = null;
        continue;
      }
    }

    // 4. 若處於作用中之父項目群組且縮排小於 CommonMark §5.2 所需最小寬度，正規化補齊縮排
    if (group !== null && item.indent < group.childIndent) {
      lines[i] = ' '.repeat(group.childIndent) + curr.trimStart();
      group.childListKind ??= item.orderNumber !== null ? 'ordered' : 'unordered';
      changed = true;
    }
  }

  // 還原程式碼區塊
  return { result: restoreFencedCodeBlocks(lines.join('\n'), codeBlocks), changed };
}

/**
 * 修正自 AI（如 Gemini、ChatGPT 等）複製內容中殘留的 LaTeX 數學與比較符號。
 *
 * 將常見的獨立 LaTeX 符號標記（如 $\le$、$\ge$、$\neq$ 等）轉換為標準 Unicode 符號（≤、≥、≠ 等）。
 * 支援帶有 $ 標記（如 $\le$）、公式內部運算子符號（如 $x \le y$ 轉為 $x ≤ y$）與不帶 $ 標記之獨立 LaTeX 巨集（如 \le 35）。
 * 同時保護多行程式碼區塊（```...```）與行內程式碼（`...`），防止程式碼內容遭誤取代。
 *
 * @param text 待處理的文字內容
 * @returns 轉換後的文字內容
 */
export function fixMathSymbols(text: string): string {
  // 保護多行圍欄程式碼區塊與行內程式碼，避免取代程式碼內容
  const { maskedText: textWithoutCode, restore } = maskCodeBlocksAndInlineCode(text);

  let result = textWithoutCode;

  // 1. 取代帶有獨立 $ 標記的 LaTeX 符號（如 $\le$, $ \le $）
  result = result
    .replace(/\$\s*\\(?:le|leq)\s*\$/g, '≤')
    .replace(/\$\s*\\(?:ge|geq)\s*\$/g, '≥')
    .replace(/\$\s*\\(?:ne|neq)\s*\$/g, '≠')
    .replace(/\$\s*\\approx\s*\$/g, '≈')
    .replace(/\$\s*\\pm\s*\$/g, '±')
    .replace(/\$\s*\\times\s*\$/g, '×')
    .replace(/\$\s*\\div\s*\$/g, '÷')
    .replace(/\$\s*\\(?:degree|circ)\s*\$/g, '°')
    .replace(/\$\s*\\sim\s*\$/g, '~')
    .replace(/\$\s*\\infty\s*\$/g, '∞');

  // 2. 取代行內數學式 $...$ 內部的運算子符號（如 $x \le y$ 轉為 $x ≤ y$）
  result = result.replace(/\$([^$\r\n]+)\$/g, (_, inner) => {
    const replaced = inner
      .replace(/\\(?:le|leq)\b/g, '≤')
      .replace(/\\(?:ge|geq)\b/g, '≥')
      .replace(/\\(?:ne|neq)\b/g, '≠')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\pm\b/g, '±')
      .replace(/\\times\b/g, '×')
      .replace(/\\div\b/g, '÷')
      .replace(/\\degree\b/g, '°')
      .replace(/\^\{\\circ\}|\^\\circ\b/g, '°');
    return `$${replaced}$`;
  });

  // 3. 取代無 $ 標記但獨立出現的 LaTeX 符號（如 \le 35 轉為 ≤ 35）
  result = result
    .replace(/(?<![\\a-zA-Z])\\(?:le|leq)(?![a-zA-Z])/g, '≤')
    .replace(/(?<![\\a-zA-Z])\\(?:ge|geq)(?![a-zA-Z])/g, '≥')
    .replace(/(?<![\\a-zA-Z])\\(?:ne|neq)(?![a-zA-Z])/g, '≠')
    .replace(/(?<![\\a-zA-Z])\\approx(?![a-zA-Z])/g, '≈')
    .replace(/(?<![\\a-zA-Z])\\pm(?![a-zA-Z])/g, '±')
    .replace(/(?<![\\a-zA-Z])\\times(?![a-zA-Z])/g, '×')
    .replace(/(?<![\\a-zA-Z])\\div(?![a-zA-Z])/g, '÷');

  // 還原程式碼區塊與行內程式碼
  return restore(result);
}

/**
 * 掃描字串中所有未被反斜線逸出的連續星號序列。
 *
 * @param text 待掃描的文字內容
 * @returns 星號序列的位置與長度清單
 */
function findAsteriskRuns(text: string): { index: number; length: number }[] {
  const runs: { index: number; length: number }[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '*') {
      let backslashes = 0;
      for (let b = i - 1; b >= 0 && text[b] === '\\'; b--) {
        backslashes++;
      }
      if (backslashes % 2 === 1) {
        i++;
        continue;
      }
      const start = i;
      while (i < text.length && text[i] === '*') {
        i++;
      }
      runs.push({ index: start, length: i - start });
    } else {
      i++;
    }
  }
  return runs;
}

/**
 * 判斷以單一星號 `*` 開頭之文字行是否為 Markdown 斜體語法（如 `*斜體*：`），而非漏掉空格的無序清單（如 `*項目`）。
 *
 * 依據 CommonMark 強調語法規範 (Issue #19)：
 * - 先遮罩行內反引號程式碼（`...`），防止程式碼內部的星號干擾配對。
 * - 掃描行內所有未逸出的星號序列（Asterisk Runs）：
 *   若首個星號序列長度為 1，且後續存在第一個奇數長度（1 或 3）之星號序列，
 *   同時該閉合星號序列左側緊鄰非空白字元（具備 Right-Flanking 閉合特性），則判定為合法斜體開頭。
 *
 * @param line 待檢查之單行文字
 * @returns 若行首星號屬於成對斜體語法則回傳 true，否則回傳 false
 */
function isStartsWithItalicAsterisk(line: string): boolean {
  const withoutInlineCode = replaceInlineCodeSpansInLine(line, (sp) => 'a'.repeat(sp.raw.length));
  const runs = findAsteriskRuns(withoutInlineCode);
  if (runs.length < 2 || runs[0].length !== 1) return false;

  // 尋找與行首單一星號配對的下一個奇數長度星號序列（略過中間成對的 ** 粗體）
  for (let i = 1; i < runs.length; i++) {
    if (runs[i].length % 2 === 1) {
      const closeIndex = runs[i].index;
      const prevChar = withoutInlineCode[closeIndex - 1];
      // 若下一個單星號左側為非空白字元，代表它成功閉合了行首的斜體星號；
      // 若左側為空白字元（如 `*清單項目 *內部斜體*`），代表它是新一段斜體的起點，行首星號並未閉合。
      return Boolean(prevChar && !/\s/.test(prevChar));
    }
  }
  return false;
}

/**
 * 檢查字元是否為 CommonMark / Unicode 標點或符號字元。
 *
 * 對齊 `markdown-it` (`isPunctChar`: `ucmicro.P || ucmicro.S`) 與 CommonMark §2.1 規範，
 * 涵蓋標準 ASCII 標點與符號（含反引號 `` ` ``、`+`、`$`、`~` 等 `\p{S}` 符號）以及全形/CJK 標點符號（如 「」『』【】《》〈〉（）“”‘’！？、。，；：… 等）。
 *
 * @param ch 待檢查之單一字元
 * @returns 若為標點或符號字元則回傳 true，否則回傳 false
 */
function isUnicodePunctuation(ch: string): boolean {
  if (!ch) return false;
  return /[\p{P}\p{S}]/u.test(ch);
}

/**
 * 檢查字元是否為 CJK 中日韓文字元或英數字元。
 *
 * @param ch 待檢查之單一字元
 * @returns 若為 CJK 或英數字元則回傳 true
 */
function isCJKOrAlphanumeric(ch: string): boolean {
  if (!ch) return false;
  return /[\u4e00-\u9fa5\u3040-\u30ffA-Za-z0-9]/.test(ch);
}

/**
 * 修正單行文字中的粗體標記排版，包含消除標記內首尾空白、移除空粗體標記以及最佳化中英文字界空格。
 *
 * @param line 待處理的單行文字
 * @returns 修正粗體排版後的單行文字
 */
function fixBoldInLine(line: string): string {
  // 若該行為 Markdown 水平分隔線（如 *** 或 * * *），直接保留不更動
  if (/^\s*(\*\s*){3,}$/.test(line)) return line;

  // 保護行內程式碼區塊（CommonMark §6.1 極大反引號匹配），避免更改程式碼內容中的星號
  const codeSpans: string[] = [];
  const textWithoutCode = replaceInlineCodeSpansInLine(line, (span) => {
    codeSpans.push(span.raw);
    return `\x00CODE_${codeSpans.length - 1}\x00`;
  });

  const runs = findAsteriskRuns(textWithoutCode);
  if (runs.length < 2) return line;

  let result = '';
  let lastIndex = 0;
  let r = 0;

  while (r < runs.length) {
    const openRun = runs[r];
    // 單一星號為清單項目或斜體標記，略過
    if (openRun.length === 1) {
      r++;
      continue;
    }

    // 四個以上星號為無效空粗體（****），直接移除
    if (openRun.length === 4) {
      result += textWithoutCode.slice(lastIndex, openRun.index);
      lastIndex = openRun.index + openRun.length;
      r++;
      continue;
    }

    // 向後尋找配對的閉合星號序列（長度 >= 2）
    let closeRunIdx = -1;
    for (let nextR = r + 1; nextR < runs.length; nextR++) {
      if (runs[nextR].length >= 2) {
        closeRunIdx = nextR;
        break;
      }
    }

    if (closeRunIdx === -1) {
      break;
    }

    const closeRun = runs[closeRunIdx];
    result += textWithoutCode.slice(lastIndex, openRun.index);

    // 支援粗斜體（***）標記：外層保留單一斜體星號
    const isTripleOpen = openRun.length === 3;
    const isTripleClose = closeRun.length === 3;
    const outerOpen = isTripleOpen ? '*' : '';
    const outerClose = isTripleClose ? '*' : '';

    const content = textWithoutCode.slice(openRun.index + openRun.length, closeRun.index);

    // 若標記內部皆為空白字元（如 ** **），視為空粗體清除
    if (content.trim() === '') {
      lastIndex = closeRun.index + closeRun.length;
      r = closeRunIdx + 1;
      continue;
    }

    // 將粗體內部首尾多餘的空白移至粗體外側
    const leadingSpace = content.match(/^[ \t]+/)?.[0] || '';
    const trailingSpace = content.match(/[ \t]+$/)?.[0] || '';
    const trimmed = content.slice(leadingSpace.length, content.length - trailingSpace.length);
    const restoredTrimmed = trimmed.replace(/\x00CODE_(\d+)\x00/g, (_, idx) => codeSpans[parseInt(idx, 10)]);

    // 取得相鄰的前後字元
    const prevChar = (result + outerOpen).length > 0 ? (result + outerOpen)[(result + outerOpen).length - 1] : '';
    const nextChar = closeRun.index + closeRun.length < textWithoutCode.length ? textWithoutCode[closeRun.index + closeRun.length] : '';

    const isCJK = (ch: string) => /[\u4e00-\u9fa5\u3040-\u30ff]/.test(ch);

    let prefixSpace = leadingSpace;
    let suffixSpace = trailingSpace;

    // 1. 若粗體為純英數或技術名詞（如 Node.js、Vue.js、A+ 等），且相鄰字元為 CJK 中日文字，則於外側補入排版空格
    const isAlphanumeric = /^[A-Za-z0-9_#+\-@./:&~%\s]+$/.test(restoredTrimmed.trim()) && /[A-Za-z0-9]/.test(restoredTrimmed);
    if (isAlphanumeric) {
      if (isCJK(prevChar) && !prefixSpace && !result.endsWith(' ')) {
        prefixSpace = ' ';
      }
      if (isCJK(nextChar) && !suffixSpace && !textWithoutCode.slice(closeRun.index + closeRun.length).startsWith(' ')) {
        suffixSpace = ' ';
      }
    }

    // 2. CommonMark Delimiter Flanking 合規性修復（解決 CJK 字元與引號/括號/行內反引號交界處粗體未渲染問題）：
    // (a) 若粗體以標點或符號開頭（如 「【《（"` 等），且前置字元為非空格非標點之 CJK/英數字元（如 "了**「" 或 "選擇**`cmd`"），
    //     依 CommonMark §6.2 規範該 ** 不具備 left-flanking 特性，必須於左側補齊空格（"了 **「"）方可成功開啟粗體。
    const startsWithPunctuation = isUnicodePunctuation(restoredTrimmed[0]);
    if (startsWithPunctuation && isCJKOrAlphanumeric(prevChar) && !prefixSpace && !result.endsWith(' ')) {
      prefixSpace = ' ';
    }

    // (b) 若粗體以標點或符號結尾（如 」】》）"` 等），且後續字元為非空格非標點之 CJK/英數字元（如 "）**是" 或 "`cmd`**是"），
    //     依 CommonMark §6.2 規範該 ** 不具備 right-flanking 特性，必須於右側補齊空格（"）** 是"）方可成功閉合粗體。
    const endsWithPunctuation = isUnicodePunctuation(restoredTrimmed[restoredTrimmed.length - 1]);
    if (endsWithPunctuation && isCJKOrAlphanumeric(nextChar) && !suffixSpace && !textWithoutCode.slice(closeRun.index + closeRun.length).startsWith(' ')) {
      suffixSpace = ' ';
    }

    // 若前置結果已具備空格且 prefixSpace 亦包含空格，則消除重複空格
    if (result.endsWith(' ') && prefixSpace.startsWith(' ')) {
      prefixSpace = prefixSpace.trimStart();
    }
    // 若後續文字已具備空格且 suffixSpace 亦包含空格，則消除重複空格
    if (textWithoutCode.slice(closeRun.index + closeRun.length).startsWith(' ') && suffixSpace.endsWith(' ')) {
      suffixSpace = suffixSpace.trimEnd();
    }

    result += `${prefixSpace}${outerOpen}**${trimmed}**${outerClose}${suffixSpace}`;
    lastIndex = closeRun.index + closeRun.length;
    r = closeRunIdx + 1;
  }

  result += textWithoutCode.slice(lastIndex);
  result = result.replace(/\x00CODE_(\d+)\x00/g, (_, idx) => codeSpans[parseInt(idx, 10)]);
  return result;
}

/**
 * 修正 Markdown 文字中的粗體排版與邊界空格問題。
 *
 * 逐行嚴格配對成對的粗體星號標記，修剪標記內部首尾多餘空白並移至外側、清除空粗體標記，
 * 同時保護行內程式碼不受干擾，避免跨標籤誤配導致一般文字被轉為粗體。
 *
 * @param text 待處理的文字內容
 * @returns 修正粗體排版後的文字內容
 */
export function fixBoldFormatting(text: string): string {
  const { maskedText, blocks } = maskFencedCodeBlocks(text);
  const fixed = maskedText.split('\n').map(fixBoldInLine).join('\n');
  return restoreFencedCodeBlocks(fixed, blocks);
}

/**
 * 表格結構修復與拼接演算法。
 *
 * 掃描並重組 Markdown 表格，自動忽略表格內部非預期插入的空白行與孤立管線字元，
 * 依據標頭與分隔線欄位數量自動縫合斷裂跨行的儲存格資料，並將分散的資料列合併為標準 GFM 表格區塊。
 *
 * @param content 待修復之 Markdown 內容
 * @returns 包含修復後內容與修復表格總數之物件
 */
function repairMarkdownTables(content: string): { result: string; fixedCount: number } {
  const { maskedText, blocks: fencedBlocks } = maskFencedCodeBlocks(content);
  const lines = maskedText.split('\n');
  const outputLines: string[] = [];
  let i = 0;
  let fixedTables = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 剔除任何獨立存在於表格外的孤立管線字元行（例如單獨一行的 "|" 或 " | "）
    if (isGlitchPipeLine(trimmed) && trimmed !== '') {
      fixedTables++;
      i++;
      continue;
    }

    // 偵測潛在表格標頭行：包含管線符號且非孤立管線行、非標題行與非區塊標籤
    if (!isGlitchPipeLine(trimmed) && trimmed.includes('|') && isPotentialTableRow(trimmed) && !isHeaderOrHeading(trimmed)) {
      // 向前探查接下來數行中是否存在合法之分隔線（| --- | --- |）
      let separatorIndex = -1;
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const nextTrimmed = lines[j].trim();
        if (isGlitchPipeLine(nextTrimmed)) continue; // 略過標頭與分隔線之間的非預期空白或孤立管線行
        if (isTableSeparator(nextTrimmed)) {
          separatorIndex = j;
          break;
        } else {
          break; // 若次一非空行非分隔線，則視為非標準表格起點
        }
      }

      if (separatorIndex !== -1) {
        // 確認偵測到表格結構，開始收集並修復所有資料行
        const tableRows: string[] = [];

        // 解析標頭與分隔線欄位
        const headerCells = splitTableCells(lines[i]);
        const sepCells = splitTableCells(lines[separatorIndex]);
        const expectedCols = Math.max(headerCells.length, sepCells.length, 1);

        // 補齊標頭與分隔線缺失之欄位
        while (headerCells.length < expectedCols) headerCells.push('');
        while (sepCells.length < expectedCols) sepCells.push('---');

        // 標準化分隔線儲存格（確保至少 3 個短橫線，並保留對齊冒號，消除內部多餘空白）
        const normalizedSepCells = sepCells.map((cell) => {
          const clean = cell.replace(/\s+/g, '');
          const leftColon = clean.startsWith(':');
          const rightColon = clean.endsWith(':') && clean.length > 1;
          const dashes = clean.replace(/:/g, '');
          const dashCount = dashes.length >= 3 ? dashes : '---';
          return `${leftColon ? ':' : ''}${dashCount}${rightColon ? ':' : ''}`;
        });

        tableRows.push(formatTableRow(headerCells));
        tableRows.push(formatTableRow(normalizedSepCells));

        let cursor = separatorIndex + 1;
        let currentCells: string[] = [];
        let isLastCellOpen = false;
        let hadGlitches = separatorIndex > i + 1;

        // 逐行掃描後續表格資料列
        while (cursor < lines.length) {
          const curLine = lines[cursor];
          const curTrimmed = curLine.trim();

          // 1. 空白行或孤立管線符號行處理
          if (isGlitchPipeLine(curTrimmed)) {
            // 向前探查：若後續仍有有效表格資料行且非新表格起點，則跳過此非預期空行
            let hasMoreTableDataAhead = false;
            const lookaheadLimit = Math.min(cursor + 20, lines.length);

            if (currentCells.length === 0) {
              // 目前列已完成，次一資料列必須為具備管線字元之表格行
              for (let k = cursor + 1; k < lookaheadLimit; k++) {
                const lookahead = lines[k].trim();
                if (isGlitchPipeLine(lookahead)) continue;
                if (isNewTableStart(k, lines) || isHeaderOrHeading(lookahead) || isBlockBoundary(lookahead)) {
                  break;
                }
                if (isPotentialTableRow(lookahead)) {
                  hasMoreTableDataAhead = true;
                }
                break;
              }
            } else {
              // 目前列尚未完成，後續可能夾帶無管線之儲存格換行內容（例如：<br>文字<br>）
              // 只要在區塊邊界或新表格起點前仍存在管線資料行，或帶有 <br> 標籤之接續行，即視為目前列或表格之延續
              for (let k = cursor + 1; k < lookaheadLimit; k++) {
                const lookahead = lines[k].trim();
                if (isGlitchPipeLine(lookahead)) continue;
                if (isNewTableStart(k, lines) || isHeaderOrHeading(lookahead) || isBlockBoundary(lookahead)) {
                  break;
                }
                if (isPotentialTableRow(lookahead) || /^<\s*br\s*\/?>/i.test(lookahead)) {
                  hasMoreTableDataAhead = true;
                  break;
                }
                // 若前一儲存格未閉合且以 <br> 結尾，其後續首個非空行亦為跨行接續
                if (isLastCellOpen && /(?:<\s*br\s*\/?>\s*)+$/i.test(currentCells[currentCells.length - 1])) {
                  hasMoreTableDataAhead = true;
                  break;
                }
              }
            }

            if (hasMoreTableDataAhead) {
              hadGlitches = true;
              cursor++;
              continue;
            } else {
              // 後續無有效表格資料，視為表格區塊結束
              break;
            }
          }

          // 2. 區塊邊界檢查（標題、程式碼區塊、引號、分隔線或新表格起點）
          if (isHeaderOrHeading(curTrimmed) || isBlockBoundary(curTrimmed) || isNewTableStart(cursor, lines)) {
            break;
          }

          // 3. 資料行處理
          if (curTrimmed.includes('|')) {
            const startsWithPipe = curTrimmed.startsWith('|');
            const endsWithPipe = curTrimmed.endsWith('|');
            const extracted = splitTableCells(curLine);
            let justFlushed = false;

            for (let eIdx = 0; eIdx < extracted.length; eIdx++) {
              const cell = extracted[eIdx];

              // 若剛完成上一列且此儲格為雙管線 (||) 產生的空字串，則略過該黏合符號
              if (justFlushed && cell === '' && currentCells.length === 0) {
                justFlushed = false;
                continue;
              }
              justFlushed = false;

              // 若上一列最後儲存格未封閉且此行未以管線符號開頭，則首個元素為前一儲存格之跨行接續
              if (eIdx === 0 && isLastCellOpen && !startsWithPipe && currentCells.length > 0) {
                currentCells[currentCells.length - 1] = mergeCellContent(currentCells[currentCells.length - 1], cell);
                hadGlitches = true;
              } else {
                currentCells.push(cell);
              }

              // 檢查行尾最後一個儲存格是否保持開啟未閉合狀態（例如結尾未帶管線且以 <br> 結尾，或後續有接續內容）
              const isLastCellInLine = eIdx === extracted.length - 1;
              if (isLastCellInLine && !endsWithPipe) {
                const lastVal = currentCells[currentCells.length - 1];
                const endsWithBr = /(?:<\s*br\s*\/?>\s*)+$/i.test(lastVal);
                if (endsWithBr || isContinuationAhead(cursor, lines)) {
                  isLastCellOpen = true;
                  hadGlitches = true;
                } else {
                  isLastCellOpen = false;
                }
              } else if (isLastCellInLine && endsWithPipe) {
                isLastCellOpen = false;
              }

              // 若已湊齊一整列的所有欄位且最後儲存格非開啟狀態，輸出為完整表格資料列
              if (currentCells.length === expectedCols && !isLastCellOpen) {
                tableRows.push(formatTableRow(currentCells));
                currentCells = [];
                isLastCellOpen = false;
                justFlushed = true;
              }
            }

            cursor++;
          } else {
            // 目前行不含管線符號
            if (currentCells.length > 0) {
              const lastCellVal = currentCells[currentCells.length - 1] || '';
              const isCellBrContinuation =
                isLastCellOpen &&
                (/^<\s*br\s*\/?>/i.test(curTrimmed) || /(?:<\s*br\s*\/?>\s*)+$/i.test(lastCellVal));

              // 向前確認後續是否仍有管線資料行（避免誤吞表格後之一般段落文字）
              let hasTablePipeAhead = false;
              const lookaheadLimit = Math.min(cursor + 20, lines.length);
              for (let k = cursor; k < lookaheadLimit; k++) {
                const lookahead = lines[k].trim();
                if (isGlitchPipeLine(lookahead)) continue;
                if (isNewTableStart(k, lines) || isHeaderOrHeading(lookahead) || isBlockBoundary(lookahead)) {
                  break;
                }
                if (isPotentialTableRow(lookahead)) {
                  hasTablePipeAhead = true;
                  break;
                }
              }

              if (!hasTablePipeAhead && !isCellBrContinuation) {
                // 若後續已無管線資料行且非明確之儲存格跨行接續，目前表格結束
                break;
              }

              hadGlitches = true;
              if (isLastCellOpen) {
                // 若前一儲存格未封閉，將此行文字合併進前一儲存格
                currentCells[currentCells.length - 1] = mergeCellContent(currentCells[currentCells.length - 1], curTrimmed);
              } else if (currentCells.length < expectedCols) {
                // 若前一儲存格已封閉但該列尚未湊滿，將此行文字作為獨立儲存格填入
                currentCells.push(curTrimmed);
                isLastCellOpen = true;
              }

              // 若目前行結尾帶有 <br> 標籤或後續仍有跨行接續，保持開啟狀態；否則正常閉合儲存格
              if (/(?:<\s*br\s*\/?>\s*)+$/i.test(curTrimmed) || isContinuationAhead(cursor, lines)) {
                isLastCellOpen = true;
              } else {
                isLastCellOpen = false;
              }

              if (currentCells.length === expectedCols && !isLastCellOpen) {
                tableRows.push(formatTableRow(currentCells));
                currentCells = [];
                isLastCellOpen = false;
              }
              cursor++;
            } else {
              // 目前列已滿且此行無管線符號，表格結束
              break;
            }
          }
        }

        // 若掃描結束後仍有未閉合/未湊滿之資料列，補齊並輸出
        if (currentCells.length > 0) {
          hadGlitches = true;
          while (currentCells.length < expectedCols) {
            currentCells.push('');
          }
          tableRows.push(formatTableRow(currentCells));
          currentCells = [];
          isLastCellOpen = false;
        }

        // 清理表格後方緊隨之孤立殘留管線行或空白行
        while (cursor < lines.length && isGlitchPipeLine(lines[cursor].trim())) {
          if (lines[cursor].trim() !== '') hadGlitches = true;
          cursor++;
        }

        // 確保表格上方具備適當之空行區隔
        if (outputLines.length > 0 && outputLines[outputLines.length - 1].trim() !== '') {
          outputLines.push('');
        }

        // 寫入完整連續表格資料行
        outputLines.push(...tableRows);

        // 若表格後方非空白行且未達文末，追加空行區隔
        if (cursor < lines.length && lines[cursor].trim() !== '') {
          outputLines.push('');
        }

        // 比對原始片段與重構片段是否發生變更（排除末尾空白行造成的比對誤差）
        const origFullSlice = lines.slice(i, cursor).join('\n').trim();
        const reconstructed = tableRows.join('\n').trim();
        if (origFullSlice !== reconstructed || hadGlitches) {
          fixedTables++;
        }

        i = cursor;
        continue;
      }
    }

    outputLines.push(line);
    i++;
  }

  return {
    result: restoreFencedCodeBlocks(outputLines.join('\n'), fencedBlocks),
    fixedCount: fixedTables,
  };
}

/**
 * 檢查字串是否為空行或僅包含管線符號與空白字元之無效行（例如：`|`、`||`、`|   |`）。
 *
 * @param line 待檢查之文字行
 * @returns 若為無效管線行則回傳 true，否則回傳 false
 */
function isGlitchPipeLine(line: string): boolean {
  const noPipes = line.replace(/\|/g, '').trim();
  return noPipes.length === 0;
}

/**
 * 驗證文字行是否符合 Markdown 表格分隔線語法結構（例如：`| --- | :---: | ---: |` 或 `| : - : | : - |`）。
 *
 * @param line 待驗證之文字行字串
 * @returns 若符合分隔線語法結構則回傳 true，否則回傳 false
 */
function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  // 依 GFM 規範，表格分隔線必須同時包含短橫線與管線符號，避免誤判水平分隔線 (---)
  if (!trimmed.includes('-') || !trimmed.includes('|')) return false;
  // 必須只包含 |, :, -, 空格等分隔字元
  if (trimmed.replace(/[|\s:\-]/g, '').length !== 0) return false;

  // 依管線符號切割儲存格並排除首尾空字串
  const rawSegments = trimmed.split('|');
  const cells = rawSegments
    .map((c) => c.trim())
    .filter((c, idx, arr) => {
      if ((idx === 0 || idx === arr.length - 1) && c === '') return false;
      return true;
    });

  if (cells.length === 0) return false;
  return cells.every((cell) => {
    const dashes = cell.replace(/[^-\s]/g, '').replace(/\s+/g, '');
    return dashes.length >= 1;
  });
}

/**
 * 判斷文字行是否具備表格資料行之特徵（包含管線字元且非純語法區塊標籤）。
 *
 * @param line 待判斷之文字行字串
 * @returns 若符合表格資料行特徵則回傳 true，否則回傳 false
 */
function isPotentialTableRow(line: string): boolean {
  if (
    line.startsWith('#') ||
    line.startsWith('```') ||
    line.startsWith('~~~') ||
    line.startsWith('\x00FENCED_') ||
    line.startsWith('>')
  ) {
    return false;
  }
  // 必須包含至少一個管線符號且移除管線後包含實質文字
  return line.includes('|') && line.replace(/\|/g, '').trim().length > 0;
}

/**
 * 判斷文字行是否為 Markdown 標題行（例如：`# 標題`）。
 *
 * @param line 待判斷之文字行字串
 * @returns 若為標題語法結構則回傳 true，否則回傳 false
 */
function isHeaderOrHeading(line: string): boolean {
  return /^#{1,6}\s+/.test(line);
}

/**
 * 判斷文字行是否為 Markdown 區塊邊界標籤（如程式碼區塊、引號、HTML 區塊標籤、水平線或無管線之清單）。
 *
 * @param line 待判斷之文字行字串
 * @returns 若為區塊邊界標籤則回傳 true，否則回傳 false
 */
function isBlockBoundary(line: string): boolean {
  const trimmed = line.trim();
  // 程式碼區塊開閉標籤（含遮罩佔位符）或引用區塊標記
  if (
    trimmed.startsWith('```') ||
    trimmed.startsWith('~~~') ||
    /^\x00FENCED_\d+\x00$/.test(trimmed) ||
    trimmed.startsWith('>')
  ) {
    return true;
  }
  // 水平分隔線標記（如 ***, ---, ___）
  if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) return true;
  // 清單標記且不含管線符號
  if (/^(\s*[-*+]\s+|\s*\d+\.\s+)/.test(line) && !line.includes('|')) return true;
  // 僅當文字行不含管線符號時，檢查是否為 HTML 區塊級標籤（排除行內元素如 <br>、<span>、<a> 等）
  if (
    !line.includes('|') &&
    /^<\/?(?:div|table|tbody|thead|tfoot|tr|td|th|section|article|header|footer|nav|aside|p|pre|details|summary|figure|figcaption|form|iframe|blockquote)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

/**
 * 檢查指定行索引是否為新表格之起始標頭列。
 *
 * 目前行包含管線符號且其後續緊鄰之非空行為標準表格分隔線時，判定為新表格起點，
 * 以防止多個連續表格跨空行探查時產生錯誤合併。
 *
 * @param index 待檢查之行索引
 * @param lines 全部文字行陣列
 * @returns 若為新表格起始標頭則回傳 true，否則回傳 false
 */
function isNewTableStart(index: number, lines: string[]): boolean {
  if (index >= lines.length) return false;
  const line = lines[index].trim();
  if (isHeaderOrHeading(line) || isBlockBoundary(line) || isGlitchPipeLine(line)) return false;
  if (!line.includes('|')) return false;

  // 向前探查緊鄰之次一非空行是否為分隔線
  for (let j = index + 1; j < Math.min(index + 3, lines.length); j++) {
    const next = lines[j].trim();
    if (isGlitchPipeLine(next)) continue;
    return isTableSeparator(next);
  }
  return false;
}

/**
 * 向前探查緊鄰之非空行是否為前一未閉合儲存格之跨行接續內容。
 *
 * @param cursor 目前行索引
 * @param lines 全部文字行陣列
 * @returns 若後續行具備儲存格接續特徵則回傳 true，否則回傳 false
 */
function isContinuationAhead(cursor: number, lines: string[]): boolean {
  for (let k = cursor + 1; k < Math.min(cursor + 6, lines.length); k++) {
    const next = lines[k].trim();
    if (isGlitchPipeLine(next)) continue;
    if (isNewTableStart(k, lines) || isHeaderOrHeading(next) || isBlockBoundary(next)) return false;
    // 若後續非空行以 <br> 標籤開頭，明確為儲存格接續內容
    if (/^<\s*br\s*\/?>/i.test(next)) return true;
    // 若後續非空行不以管線開頭，且包含管線符號，則為前行儲存格之跨行收尾（例如：接續說明 |）
    if (!next.startsWith('|') && next.includes('|')) return true;
    // 若後續非空行以管線開頭，代表是新資料行，目前儲存格未跨行至該行
    if (next.startsWith('|')) return false;
    // 若後續非空行既無管線也無 <br>（即純文字接續行），繼續向後檢查後續是否有跨行收尾符號
  }
  return false;
}

/**
 * 智慧合併斷裂於多行之儲存格文字。
 *
 * 專為解決自 LLM 或複製貼上時儲存格內容遭換行斷開之問題。
 * 若前段結尾或後段開頭具備 `<br>` 標籤，收斂重複冗餘之 `<br>` 為單一標準標籤；
 * 若兩側交界皆為 CJK 中文字元，直接銜接；
 * 若已有空格則保留；其餘英數或符號情況自動補入標準半形空格以維持排版。
 *
 * @param prev 前段儲存格文字內容
 * @param next 後段接續文字內容
 * @returns 合併完成之儲存格字串
 */
function mergeCellContent(prev: string, next: string): string {
  if (!prev) return next;
  if (!next) return prev;
  // 若前段結尾或後段開頭已有 <br> 標籤，收斂重複之 <br> 為單一標準標籤拼接
  const prevHasBr = /(?:<\s*br\s*\/?>\s*)+$/i.test(prev);
  const nextHasBr = /^(?:\s*<\s*br\s*\/?>)+/i.test(next);
  if (prevHasBr || nextHasBr) {
    const cleanPrev = prev.replace(/(?:\s*<\s*br\s*\/?>)+\s*$/i, '');
    const cleanNext = next.replace(/^(?:\s*<\s*br\s*\/?>)+\s*/i, '');
    if (!cleanPrev) return cleanNext;
    if (!cleanNext) return cleanPrev;
    return `${cleanPrev}<br>${cleanNext}`;
  }
  // 若交界處已具備空格字元
  if (/\s$/.test(prev) || /^\s/.test(next)) {
    return prev + next;
  }
  // 若兩側交界處皆為 CJK 中文字元，無縫銜接
  const lastChar = prev[prev.length - 1];
  const firstChar = next[0];
  if (/[\u4e00-\u9fa5\u3040-\u30ff]/.test(lastChar) && /[\u4e00-\u9fa5\u3040-\u30ff]/.test(firstChar)) {
    return prev + next;
  }
  // 其餘英數或符號情況補標準半形空格
  return `${prev} ${next}`;
}

/**
 * 將表格文字行安全分割為儲存格字串陣列，保護行內程式碼與逸出管線字元（`\|`）。
 *
 * @param line 表格文字行字串
 * @returns 儲存格字串陣列
 */
function splitTableCells(line: string): string[] {
  // 保護行內程式碼區塊（CommonMark §6.1 極大反引號匹配），避免更改程式碼內容中的管線符號
  const codeSpans: string[] = [];
  let protectedLine = replaceInlineCodeSpansInLine(line, (span) => {
    codeSpans.push(span.raw);
    return `\x00CODE_${codeSpans.length - 1}\x00`;
  });

  // 僅保護奇數反斜線逸出之管線符號（如 \|），偶數反斜線（如 \\|）保留為真實分欄邊界
  protectedLine = protectedLine.replace(/(?<!\\)((?:\\\\)*)\\\|/g, '$1\x00ESCAPED_PIPE\x00');

  let trimmed = protectedLine.trim();

  // 若開頭有管線符號，去除首個管線符號
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  // 若結尾有管線符號，去除最後一個管線符號
  if (trimmed.endsWith('|')) {
    trimmed = trimmed.slice(0, -1);
  }

  // 依管線符號分割
  const rawCells = trimmed.split('|');

  return rawCells.map((cell) => {
    let restored = cell.trim();
    // 還原逸出管線符號
    restored = restored.replace(/\x00ESCAPED_PIPE\x00/g, '\\|');
    // 還原程式碼區塊
    restored = restored.replace(/\x00CODE_(\d+)\x00/g, (_, idx) => codeSpans[parseInt(idx, 10)]);
    return restored;
  });
}

/**
 * 將儲存格字串陣列格式化為標準 GFM 表格行（例如：`| 儲存格 1 | 儲存格 2 |`）。
 * 自動將儲存格內連續多餘的 `<br>` 標籤收斂為單一 `<br>` 標籤，並清除儲存格首尾贅餘之換行標籤。
 *
 * @param cells 儲存格字串陣列
 * @returns 標準化之表格行字串
 */
function formatTableRow(cells: string[]): string {
  const normalizedCells = cells.map((cell) => {
    return cell
      .replace(/<\s*br\s*\/?>/gi, '<br>')
      .replace(/(?:<br>\s*){2,}/gi, '<br>')
      .replace(/^(?:\s*<br>\s*)+/gi, '')
      .replace(/(?:\s*<br>\s*)+$/gi, '')
      .trim();
  });
  return '| ' + normalizedCells.join(' | ') + ' |';
}
