import { describe, it, expect, beforeAll } from 'vitest';
import { renderMarkdownToHtml, registerMarkdownHighlighter } from './markdown';
import { ensureCodeHighlighterLoaded } from './code-highlight';

describe('Markdown Renderer (GFM & Alerts & Tasklists)', () => {
  beforeAll(async () => {
    await ensureCodeHighlighterLoaded(registerMarkdownHighlighter);
  });
  it('應正確解析基礎 Markdown 語法（標題、段落、粗體、斜體、刪除線）', () => {
    const md = '# 標題 1\n\n這是**粗體**與*斜體*以及~~刪除線~~。';
    const html = renderMarkdownToHtml(md);

    expect(html).toContain('<h1>標題 1</h1>');
    expect(html).toContain('<strong>粗體</strong>');
    expect(html).toContain('<em>斜體</em>');
    expect(html).toContain('<s>刪除線</s>');
  });

  describe('GitHub Alerts 支援', () => {
    it('應正確解析 5 種標準 Alert 類型（NOTE, TIP, IMPORTANT, WARNING, CAUTION）', () => {
      const types = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const;
      for (const type of types) {
        const md = `> [!${type}]\n> 這是 ${type} 的內容說明`;
        const html = renderMarkdownToHtml(md);

        expect(html).toContain(`markdown-alert-${type.toLowerCase()}`);
        expect(html).toContain(`<span>${type}</span>`);
        expect(html).toContain(`<p>這是 ${type} 的內容說明</p>`);
        expect(html).toContain('<svg');
      }
    });

    it('應支援大小寫不敏感之 Alert 標記（如 [!note], [!Warning]）', () => {
      const md = '> [!note]\n> 小寫測試\n\n> [!Warning]\n> 混合大小寫測試';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('markdown-alert-note');
      expect(html).toContain('<span>NOTE</span>');
      expect(html).toContain('markdown-alert-warning');
      expect(html).toContain('<span>WARNING</span>');
    });

    it('應支援 Alert 內部多段落內容', () => {
      const md = `> [!NOTE]
> 這是第一段內容。
> 
> 這是第二段詳細說明。
> 
> 這是第三段補充結論。`;

      const html = renderMarkdownToHtml(md);
      expect(html).toContain('markdown-alert-note');
      expect(html).toContain('<p>這是第一段內容。</p>');
      expect(html).toContain('<p>這是第二段詳細說明。</p>');
      expect(html).toContain('<p>這是第三段補充結論。</p>');
    });

    it('應支援 Alert 內部巢狀清單與程式碼區塊', () => {
      const md = `> [!TIP]
> 這是提示項目：
> - 清單項目 A
> - 清單項目 B
> 
> \`\`\`javascript
> const message = 'hello';
> \`\`\``;

      const html = renderMarkdownToHtml(md);
      expect(html).toContain('markdown-alert-tip');
      expect(html).toContain('<ul>');
      expect(html).toContain('<li>清單項目 A</li>');
      expect(html).toContain('<li>清單項目 B</li>');
      expect(html).toContain('<pre class="hljs"><code class="language-javascript">');
    });

    it('應支援 Alert 內部巢狀 GFM 表格', () => {
      const md = `> [!WARNING]
> | 欄位 1 | 欄位 2 |
> | :--- | ---: |
> | 值 A | 值 B |`;

      const html = renderMarkdownToHtml(md);
      expect(html).toContain('markdown-alert-warning');
      expect(html).toContain('<table>');
      expect(html).toContain('欄位 1');
      expect(html).toContain('欄位 2');
      expect(html).toContain('值 A');
      expect(html).toContain('值 B');
    });

    it('普通 Blockquote 不應被誤轉為 Alert', () => {
      const md = '> 這是一般的引用文字，不包含警示標籤。\n> 第二行引用。';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('<blockquote>');
      expect(html).not.toContain('markdown-alert');
    });
  });

  describe('GFM Tasklists 核取清單支援', () => {
    it('應正確將 - [ ] 與 - [x] 轉為禁用狀態的 input checkbox', () => {
      const md = `- [ ] 待辦事項 1
- [x] 已完成事項 2
- [X] 大寫完成事項 3`;

      const html = renderMarkdownToHtml(md);
      expect(html).toContain('class="task-list-item"');
      expect(html).toContain('<input type="checkbox" class="task-list-item-checkbox" disabled');
      expect(html).toContain('待辦事項 1');
      expect(html).toContain('<input type="checkbox" class="task-list-item-checkbox" checked');
      expect(html).toContain('已完成事項 2');
      expect(html).toContain('大寫完成事項 3');
    });

    it('應支援巢狀任務清單結構', () => {
      const md = `- [ ] 主任務
  - [ ] 子任務 1
  - [x] 子任務 2`;

      const html = renderMarkdownToHtml(md);
      expect(html).toContain('class="task-list-item"');
      expect(html).toContain('主任務');
      expect(html).toContain('子任務 1');
      expect(html).toContain('子任務 2');
    });
  });

  describe('Mermaid 與程式碼高亮整合', () => {
    it('應正確將 mermaid 區塊轉換為 data-raw 預留位置節點', () => {
      const md = '```mermaid\ngraph TD\nA --> B\n```';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="mermaid-wrapper"');
      expect(html).toContain('class="mermaid-diagram"');
      expect(html).toContain('data-raw="graph%20TD%0AA%20--%3E%20B"');
    });

    it('應正確高亮常見程式語言區塊', () => {
      const md = '```typescript\nconst count: number = 42;\n```';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="hljs"');
      expect(html).toContain('class="language-typescript"');
      expect(html).toContain('hljs-keyword');
    });
  });

  describe('DOMPurify 安全性過濾', () => {
    it('應過濾惡意 XSS 腳本標籤但保留 SVG 向量圖形', () => {
      const malicious = '<script>alert("XSS")</script><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle></svg>';
      const html = renderMarkdownToHtml(malicious);

      expect(html).not.toContain('<script>');
      expect(html).toContain('<svg');
      expect(html).toContain('<circle');
    });

    it('應保留 Mermaid 常用的 defs, marker, use, filter 標籤與屬性', () => {
      const svgWithDefs = '<svg><defs><marker id="arrow" markerWidth="10" markerHeight="10"></marker></defs><path d="M0,0 L10,10" marker-end="url(#arrow)" transform="rotate(45)"></path></svg>';
      const html = renderMarkdownToHtml(svgWithDefs);

      expect(html).toContain('<defs>');
      expect(html).toContain('<marker');
      expect(html).toContain('marker-end="url(#arrow)"');
      expect(html).toContain('transform="rotate(45)"');
    });
  });

  describe('LaTeX 數學公式語法解析 (mathPlugin)', () => {
    it('應正確解析行內公式並生成帶有 data-math 之 .katex-math 節點', () => {
      const md = '質能方程為 $E = mc^2$ 非常著名。';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="katex-math"');
      expect(html).toContain('data-math="E%20%3D%20mc%5E2"');
      expect(html).toContain('E = mc^2');
    });

    it('應正確解析單行獨立展示公式 ($$...$$)', () => {
      const md = '$$a^2 + b^2 = c^2$$';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="katex-display-wrapper"');
      expect(html).toContain('class="katex-math-block"');
      expect(html).toContain('data-math="a%5E2%20%2B%20b%5E2%20%3D%20c%5E2"');
    });

    it('應正確解析多行獨立展示公式 ($$\\n...\\n$$)', () => {
      const md = '$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="katex-display-wrapper"');
      expect(html).toContain('class="katex-math-block"');
      expect(html).toContain('\\sum_{i=1}^n i = \\frac{n(n+1)}{2}');
    });

    it('應正確防禦貨幣符號誤判（如 $20 and $30 不應被解析為數學公式）', () => {
      const md = '商品價格由 $20 上漲至 $30 元。';
      const html = renderMarkdownToHtml(md);

      expect(html).not.toContain('class="katex-math"');
      expect(html).toContain('$20');
      expect(html).toContain('$30');
    });

    it('公式起始或結尾含有多餘空白字元時不應解析為公式', () => {
      const md = '這不是公式：$ x $ 或 $x $ 或 $ x$。';
      const html = renderMarkdownToHtml(md);

      expect(html).not.toContain('class="katex-math"');
    });

    it('已跳脫的反斜線錢字號 (\\$) 不應被識別為公式定界符號', () => {
      const md = '價格為 \\$100 美元。';
      const html = renderMarkdownToHtml(md);

      expect(html).not.toContain('class="katex-math"');
      expect(html).toContain('$100');
    });

    it('應支援公式內部含有跳脫錢字號 (\\$)', () => {
      const md = '費用方程：$cost = \\$50$。';
      const html = renderMarkdownToHtml(md);

      expect(html).toContain('class="katex-math"');
      expect(html).toContain('cost = \\$50');
    });

    it('應支援 Issue #21 圍欄式 math 區塊公式（含大小寫與 ~~~math）且不誤攔截 latex', () => {
      const issue21Formula =
        '\\text{Sleep Need} = \\text{Base Target} + \\min(90\\text{m},\\ 0.4 \\times \\text{Prior Sleep Debt}) + \\text{Strain Bonus}_{\\le 45\\text{m}}';
      const md = [
        '```math',
        issue21Formula,
        '```',
        '',
        '```MATH',
        'E = mc^2',
        '```',
        '',
        '~~~Math',
        'a^2 + b^2 = c^2',
        '~~~',
        '',
        '> [!NOTE]',
        '> ```math',
        '> x + y = z',
        '> ```',
        '',
        '```latex',
        '\\frac{1}{2}',
        '```',
      ].join('\n');

      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');

      const blockNodes = doc.querySelectorAll('.katex-display-wrapper .katex-math-block');
      expect(blockNodes.length).toBe(4);
      expect(decodeURIComponent(blockNodes[0].getAttribute('data-math') || '')).toBe(issue21Formula);
      expect(decodeURIComponent(blockNodes[1].getAttribute('data-math') || '')).toBe('E = mc^2');
      expect(decodeURIComponent(blockNodes[2].getAttribute('data-math') || '')).toBe('a^2 + b^2 = c^2');
      expect(decodeURIComponent(blockNodes[3].getAttribute('data-math') || '')).toBe('x + y = z');

      // latex 圍欄應保留為一般程式碼區塊，不被誤轉為數學公式
      const latexCode = doc.querySelector('pre.hljs code');
      expect(latexCode).not.toBeNull();
      expect(latexCode?.textContent).toContain('\\frac{1}{2}');
    });

    it('應支援 Issue #22 GitHub 反引號定界行內公式 ($`...`$ 與 $``...``$) 並去除頭尾反引號', () => {
      const md = [
        '- **最大攝氧量 $`\\text{VO}_2\\max`$ 推估**：當有 15 分鐘以上（滿 `1.5 km`）戶外跑步紀錄時，使用 **ACSM 跑步耗氧公式**（$`0.2 \\times \\text{配速}_{\\text{m/min}} + 3.5`$）搭配儲備心率比例 $`\\%\\text{HRR}`$ 校正；無跑步紀錄時則採用 **Uth 心率比公式**（$`15.3 \\times \\text{HR}_{\\max} / \\text{RHR}`$）。',
        '- 空白修剪：$` x + y `$、跳脫錢字號：$`\\text{Price} = \\$10`$、緊接數字：$`x`$2、多反引號：$``a ` b``$。',
      ].join('\n');

      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const mathNodes = Array.from(doc.querySelectorAll('.katex-math'));

      expect(mathNodes.length).toBe(8);
      const decodedFormulas = mathNodes.map((n) => decodeURIComponent(n.getAttribute('data-math') || ''));
      expect(decodedFormulas).toEqual([
        '\\text{VO}_2\\max',
        '0.2 \\times \\text{配速}_{\\text{m/min}} + 3.5',
        '\\%\\text{HRR}',
        '15.3 \\times \\text{HR}_{\\max} / \\text{RHR}',
        'x + y',
        '\\text{Price} = \\$10',
        'x',
        'a ` b',
      ]);

      // 確認 data-math 絕未殘留開頭或結尾的反引號
      for (const node of mathNodes) {
        const raw = node.getAttribute('data-math') || '';
        expect(raw.startsWith('%60')).toBe(false);
        expect(raw.endsWith('%60')).toBe(false);
      }

      // 一般行內程式碼應維持為 <code>
      const inlineCodes = Array.from(doc.querySelectorAll('code'));
      expect(inlineCodes.some((c) => c.textContent === '1.5 km')).toBe(true);
    });

    it('應防禦反引號定界公式誤判（貨幣接行內程式碼、跨段配對、空公式與跳脫 \\$）', () => {
      const md = [
        '價格 $`100` 元。',
        '價格 $`100` 元，另一個 `200`$ 元。',
        '空公式 $``$ 與 $` `$ 不應解析。',
        '跳脫錢字號 \\$`x`$ 不應解析。',
      ].join('\n');

      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');

      expect(doc.querySelectorAll('.katex-math').length).toBe(0);
      const inlineCodes = Array.from(doc.querySelectorAll('code')).map((c) => c.textContent);
      expect(inlineCodes).toContain('100');
      expect(inlineCodes).toContain('200');
    });
  });

  describe('GFM 表格無障礙容器封裝與對齊保留', () => {
    it('應將 GFM 表格包裹於具備 tabindex、role 與 aria-label 之 .table-wrapper 容器內並保留欄位對齊', () => {
      const md = [
        '| 左對齊 | 置中 | 右對齊 |',
        '| :--- | :---: | ---: |',
        '| gemini-neon-high | LLM | 91.64 |',
      ].join('\n');

      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');

      const wrapper = doc.querySelector('.table-wrapper');
      expect(wrapper).not.toBeNull();
      expect(wrapper?.getAttribute('tabindex')).toBe('0');
      expect(wrapper?.getAttribute('role')).toBe('region');
      expect(wrapper?.getAttribute('aria-label')).toBe('資料表格');

      const table = wrapper?.querySelector('table');
      expect(table).not.toBeNull();

      const cells = Array.from(table?.querySelectorAll('tbody td') || []);
      expect(cells.length).toBe(3);
      expect(cells[0].getAttribute('style')).toContain('text-align:left');
      expect(cells[1].getAttribute('style')).toContain('text-align:center');
      expect(cells[2].getAttribute('style')).toContain('text-align:right');
    });
  });

  describe('數值與單位不換行排版外掛 (typographyPlugin)', () => {
    it('應將常見英文與符號單位前之單一半形空格替換為不換行空格 (U+00A0)', () => {
      const md =
        '規格為 128 GB、512 KB、64 B，延遲 120 ms、0.5 s、15 min、2 hr，字級 14.5 px、1.25 rem、40 ic，頻率 2.4 GHz、60 Hz，溫度 -20 °C、98.6 °F。';
      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const text = doc.querySelector('p')?.textContent || '';

      const expected = [
        '128\u00A0GB',
        '512\u00A0KB',
        '64\u00A0B',
        '120\u00A0ms',
        '0.5\u00A0s',
        '15\u00A0min',
        '2\u00A0hr',
        '14.5\u00A0px',
        '1.25\u00A0rem',
        '40\u00A0ic',
        '2.4\u00A0GHz',
        '60\u00A0Hz',
        '-20\u00A0°C',
        '98.6\u00A0°F',
      ];
      for (const token of expected) {
        expect(text).toContain(token);
      }
    });

    it('應將中文單位、千分位與範圍數值前之單一半形空格替換為不換行空格 (U+00A0)', () => {
      const md =
        '用餐 110 分鐘、2 小時 30 秒，日期 2026 年 12 月 26 日，需 3-5 天，共 1,024 個、500 筆、12 項、30 頁、1,000 元、3.5 倍、10 萬、100 億。';
      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const text = doc.querySelector('p')?.textContent || '';

      const expected = [
        '110\u00A0分鐘',
        '2\u00A0小時',
        '30\u00A0秒',
        '2026\u00A0年',
        '12\u00A0月',
        '26\u00A0日',
        '3-5\u00A0天',
        '1,024\u00A0個',
        '500\u00A0筆',
        '12\u00A0項',
        '30\u00A0頁',
        '1,000\u00A0元',
        '3.5\u00A0倍',
        '10\u00A0萬',
        '100\u00A0億',
      ];
      for (const token of expected) {
        expect(text).toContain(token);
      }
    });

    it('應嚴格保護行內程式碼、程式碼區塊、LaTeX 公式與原始行內 HTML 標籤內部不被更動', () => {
      const md = [
        '行內 `128 GB`、公式 $128 GB$、反引號公式 $`128 GB`$、原始 HTML <code>128 GB</code> 與 <kbd>15 ms</kbd>。',
        '',
        '```ts',
        'const size = "128 GB";',
        '```',
        '',
        '$$128 GB$$',
        '',
        '```math',
        '128 GB',
        '```',
      ].join('\n');

      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');

      const codes = Array.from(doc.querySelectorAll('code'));
      expect(codes[0]?.textContent).toBe('128 GB');
      expect(codes[0]?.textContent).not.toContain('\u00A0');
      expect(codes[1]?.textContent).toBe('128 GB');
      expect(codes[1]?.textContent).not.toContain('\u00A0');
      expect(doc.querySelector('kbd')?.textContent).toBe('15 ms');
      expect(doc.querySelector('kbd')?.textContent).not.toContain('\u00A0');
      expect(doc.querySelector('pre code')?.textContent).toContain('const size = "128 GB";');
      expect(doc.querySelector('pre code')?.textContent).not.toContain('\u00A0');

      const inlineMath = Array.from(doc.querySelectorAll('.katex-math'));
      expect(inlineMath.length).toBe(2);
      for (const node of inlineMath) {
        expect(decodeURIComponent(node.getAttribute('data-math') || '')).toBe('128 GB');
        expect(node.textContent).toBe('128 GB');
        expect(node.textContent).not.toContain('\u00A0');
      }

      const blockMath = Array.from(doc.querySelectorAll('.katex-math-block'));
      expect(blockMath.length).toBe(2);
      for (const node of blockMath) {
        expect(decodeURIComponent(node.getAttribute('data-math') || '')).toBe('128 GB');
        expect(node.textContent).toBe('128 GB');
        expect(node.textContent).not.toContain('\u00A0');
      }
    });

    it('應保留連結 href 與自動連結原狀，並防禦網址、型號代碼、版號與英文介系詞誤判', () => {
      const md =
        '前往 [購買 128 GB 方案](https://example.com/plan?size=128%20GB)，或 <https://example.com/2026>，裸網址 https://example.com/2026 年報告；型號 MP3 個別音軌、UTF-8 個字元、版號 1.3.8 項與 Top 10 in Taiwan。';
      const html = renderMarkdownToHtml(md);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const p = doc.querySelector('p');
      const links = Array.from(doc.querySelectorAll('a'));

      expect(links[0]?.getAttribute('href')).toBe('https://example.com/plan?size=128%20GB');
      expect(links[0]?.textContent).toBe('購買 128\u00A0GB 方案');
      expect(links[1]?.getAttribute('href')).toBe('https://example.com/2026');
      expect(links[1]?.textContent).toBe('https://example.com/2026');

      const text = p?.textContent || '';
      expect(text).toContain('https://example.com/2026 年報告');
      expect(text).toContain('MP3 個別音軌');
      expect(text).toContain('UTF-8 個字元');
      expect(text).toContain('1.3.8 項');
      expect(text).toContain('Top 10 in Taiwan');
      expect(text).not.toContain('2026\u00A0年報告');
      expect(text).not.toContain('MP3\u00A0個');
      expect(text).not.toContain('8\u00A0個字元');
      expect(text).not.toContain('1.3.8\u00A0項');
    });
  });
});
