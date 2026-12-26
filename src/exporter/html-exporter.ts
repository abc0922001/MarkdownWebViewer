/**
 * 匯出單一獨立自給之 HTML 檔案（.html）。
 *
 * 將目前預覽區渲染之 HTML 結構、已繪製之 Mermaid 向量圖形（SVG）與內嵌 CSS 樣式表封裝為單一靜態 HTML 文件，
 * 依據目前視覺主題套用對應之 Linear 樣式與色彩變數，無須相依任何外部樣式表或 CDN 即可於離線環境完整呈現。
 *
 * @param previewElement 包含已渲染 Markdown 內容之預覽容器 DOM 節點
 * @param title 文件標題與下載檔名基準，預設為 'Document'
 * @param theme 欲匯出套用之色彩主題（'dark' | 'light'），預設依據 DOM 狀態自動偵測
 */
export function exportHtml(
  previewElement: HTMLElement,
  title = 'Document',
  theme: 'dark' | 'light' = (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) ? 'dark' : 'light'
): void {
  const renderedContent = previewElement.innerHTML;
  const finalFilename = title.endsWith('.html') ? title : `${title.replace(/\.[^/.]+$/, '')}.html`;
  const isLight = theme === 'light';
  const hasKatex = renderedContent.includes('class="katex');

  // 組裝包含完整 Meta、內嵌主題 CSS 與預覽 DOM 的獨立 HTML 字串
  const standaloneHtml = `<!DOCTYPE html>
<html lang="zh-TW" class="${theme}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  ${hasKatex ? '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">\n  ' : ''}<style>
    :root {
      color-scheme: ${isLight ? 'light' : 'dark'};
      --bg-app: ${isLight ? '#FFFFFF' : '#010102'};
      --bg-surface: ${isLight ? '#F5F6F7' : '#0F1011'};
      --bg-surface-elevated: ${isLight ? '#EBECEE' : '#141516'};
      --border-subtle: ${isLight ? '#E5E7EB' : '#23252A'};
      --border-medium: ${isLight ? '#D1D5DB' : '#34343A'};
      --text-primary: ${isLight ? '#08090A' : '#F7F8F8'};
      --text-secondary: ${isLight ? '#4B5563' : '#8A8F98'};
      --accent-primary: #5E6AD2;
      --accent-hover: ${isLight ? '#4F5AB8' : '#828FFF'};
      --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      --font-mono: 'JetBrains Mono', 'Fira Code', Menlo, monospace;
      --ondine-bg: ${isLight ? '#F5F6F7' : '#0F1011'};
      --ondine-fg: ${isLight ? '#08090A' : '#F7F8F8'};
      --ondine-surface: ${isLight ? '#FFFFFF' : '#141516'};
      --ondine-surface-alt: ${isLight ? 'rgba(94, 106, 210, 0.08)' : 'rgba(94, 106, 210, 0.14)'};
      --ondine-border: #5E6AD2;
      --ondine-line: ${isLight ? '#4B5563' : '#8A8F98'};
      --ondine-muted: ${isLight ? '#4B5563' : '#D0D6E0'};
      --ondine-accent: ${isLight ? '#4F5AB8' : '#828FFF'};
      --ondine-critical: ${isLight ? '#DC2626' : '#F2555A'};
      --ondine-font: var(--font-mono);
      --ondine-radius: 6px;
      --ondine-stroke: 1.75px;
      --table-bg: ${isLight ? '#FFFFFF' : '#0F1011'};
      --table-header-bg: ${isLight ? '#F5F6F7' : '#141516'};
      --table-row-stripe: ${isLight ? 'rgba(0, 0, 0, 0.02)' : 'rgba(255, 255, 255, 0.025)'};
      --table-row-hover: ${isLight ? 'rgba(0, 0, 0, 0.04)' : 'rgba(255, 255, 255, 0.045)'};
    }
    @property --prose-measure {
      syntax: '<length>';
      inherits: true;
      initial-value: 580px;
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: var(--bg-app);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 15px;
      font-weight: ${isLight ? '400' : '380'};
      line-height: 1.75;
      padding: 36px 40px;
      display: flex;
      justify-content: center;
    }
    @media (max-width: 768px) {
      body { padding: 20px 16px; }
    }
    .markdown-container {
      --prose-measure: 40ic;
      --breakout-measure: 960px;
      inline-size: 100%;
      max-inline-size: 100%;
      text-autospace: normal;
      text-spacing-trim: normal;
    }
    .markdown-container :is(pre, code, kbd, samp, .katex, .katex-math, .katex-display-wrapper, .mermaid-wrapper),
    .markdown-container :is(pre, code, kbd, samp, .katex, .katex-math, .katex-display-wrapper, .mermaid-wrapper) * {
      text-autospace: no-autospace;
      text-spacing-trim: space-all;
    }
    .markdown-container :is(pre, code:not(pre code), kbd, samp) {
      font-weight: 400;
    }
    .markdown-container img {
      max-inline-size: 100%;
      height: auto;
    }
    .markdown-container > :is(h1, h2, h3, h4, h5, h6, p, ul, ol, blockquote, hr, .markdown-alert) {
      max-inline-size: min(100%, var(--prose-measure, 40ic));
      margin-inline: auto;
    }
    .markdown-container > :is(.table-wrapper, table:not(.table-wrapper > table), pre, .mermaid-wrapper, .katex-display-wrapper) {
      max-inline-size: min(100%, var(--breakout-measure, 960px));
      margin-inline: auto;
    }
    h1, h2, h3, h4, h5, h6 {
      margin-top: 1.75em;
      margin-bottom: 0.6em;
      font-weight: 600;
      line-height: 1.35;
      color: var(--text-primary);
      letter-spacing: -0.02em;
      text-wrap: balance;
    }
    h1 { font-size: 2em; padding-bottom: 0.3em; border-bottom: 1px solid var(--border-subtle); }
    h2 { font-size: 1.5em; margin-top: 2.2em; margin-bottom: 0.5em; }
    h3 { font-size: 1.25em; margin-top: 1.8em; margin-bottom: 0.4em; }
    h4 { font-size: 1.08em; margin-top: 1.5em; margin-bottom: 0.35em; }
    p { margin-bottom: 1em; text-wrap: pretty; }
    ul, ol { margin-bottom: 1em; padding-left: 1.75em; }
    li { margin-top: 0.35em; margin-bottom: 0.35em; text-wrap: pretty; }
    blockquote {
      margin-block: 1.25em;
      padding: 0.6em 1.2em;
      color: var(--text-secondary);
      background: var(--bg-surface);
      border-left: 3px solid var(--accent-primary);
      border-radius: 0 6px 6px 0;
      text-wrap: pretty;
    }
    a { color: var(--accent-hover); text-decoration-line: underline; text-decoration-color: transparent; text-decoration-thickness: 1px; text-underline-offset: 0.2em; }
    a:hover { text-decoration-color: var(--accent-hover); }
    hr { height: 1px; margin-block: 2em; background: var(--border-subtle); border: 0; }
    .table-wrapper {
      inline-size: 100%;
      max-inline-size: 100%;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      margin-block: 1.5em;
      background-color: var(--table-bg);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
    }
    .table-wrapper:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: 2px; }
    table {
      display: table;
      inline-size: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 13.5px;
      line-height: 1.5;
      font-variant-numeric: tabular-nums;
      background-color: var(--table-bg);
    }
    table:not(.table-wrapper > table) {
      margin-block: 1.5em;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      overflow: hidden;
    }
    th, td {
      padding: 8px 12px;
      text-align: left;
      vertical-align: middle;
      word-break: normal;
      overflow-wrap: normal;
    }
    :is(th, td):not(:last-child) { border-inline-end: 1px solid var(--border-subtle); }
    thead th {
      background-color: var(--table-header-bg);
      color: var(--text-primary);
      font-weight: 600;
      white-space: nowrap;
      border-block-end: 1px solid var(--border-medium);
    }
    :not(thead) > tr > th {
      background-color: var(--table-header-bg);
      color: var(--text-primary);
      font-weight: 600;
      white-space: nowrap;
    }
    tbody tr:not(:last-child) > :is(td, th),
    table:not(:has(tbody)) tr:not(:last-child) > :is(td, th) {
      border-block-end: 1px solid var(--border-subtle);
    }
    tfoot :is(td, th) { border-block-start: 1px solid var(--border-medium); }
    :is(th, td) code:not(pre code) { white-space: nowrap; }
    tbody tr:nth-child(even) { background-color: var(--table-row-stripe); }
    tbody tr:hover { background-color: var(--table-row-hover); }
    code:not(pre code) {
      font-family: var(--font-mono);
      font-size: 0.88em;
      padding: 0.2em 0.45em;
      background: ${isLight ? '#EAECEF' : 'var(--bg-surface-elevated)'};
      border: 1px solid ${isLight ? '#D1D5DB' : 'var(--border-subtle)'};
      border-radius: 4px;
      color: ${isLight ? '#1F2328' : '#E2E8F0'};
    }
    pre {
      margin-block: 1.4em;
      padding: 14px 18px;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 13.5px;
      line-height: 1.6;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
    }
    pre code { color: ${isLight ? '#24292E' : '#ECEFF4'}; }
    ${isLight ? `
    .hljs-keyword, .hljs-selector-tag, .hljs-subst { color: #D73A49; font-weight: 500; }
    .hljs-string, .hljs-title.class_, .hljs-section, .hljs-attribute, .hljs-literal, .hljs-template-tag, .hljs-template-variable, .hljs-type, .hljs-addition { color: #22863A; }
    .hljs-comment, .hljs-quote, .hljs-deletion, .hljs-meta { color: #6A737D; font-style: italic; }
    .hljs-number, .hljs-regexp, .hljs-link { color: #005CC5; }
    .hljs-variable, .hljs-punctuation { color: #24292E; }
    .hljs-title, .hljs-title.function_, .hljs-attr { color: #6F42C1; }
    .hljs-symbol, .hljs-bullet { color: #E36209; }
    ` : `
    .hljs-keyword, .hljs-selector-tag, .hljs-subst { color: #81A1C1; font-weight: 500; }
    .hljs-string, .hljs-title.class_, .hljs-section, .hljs-attribute, .hljs-literal, .hljs-template-tag, .hljs-template-variable, .hljs-type, .hljs-addition { color: #A3BE8C; }
    .hljs-comment, .hljs-quote, .hljs-deletion, .hljs-meta { color: #616E88; font-style: italic; }
    .hljs-number, .hljs-regexp, .hljs-link { color: #B48EAD; }
    .hljs-variable, .hljs-punctuation { color: #D8DEE9; }
    .hljs-title, .hljs-title.function_, .hljs-attr { color: #88C0D0; }
    .hljs-symbol, .hljs-bullet { color: #EBCB8B; }
    `}
    .mermaid-wrapper {
      margin-block: 1.75em;
      padding: 24px;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      display: flex;
      justify-content: center;
      overflow-x: auto;
    }
    .mermaid-wrapper .mermaid-diagram { width: 100%; }
    .mermaid-wrapper svg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
    .katex-display-wrapper {
      margin-block: 1.5em;
      padding: 16px 20px;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      display: flex;
      overflow-x: auto;
    }
    .katex-display-wrapper .katex-math-block { margin: 0 auto; }
    .katex-display-wrapper .katex-display { margin: 0; text-align: center; }
    .katex .katex-mathml { clip: rect(1px, 1px, 1px, 1px) !important; clip-path: inset(50%) !important; height: 1px !important; overflow: hidden !important; position: absolute !important; padding: 0 !important; width: 1px !important; white-space: nowrap !important; }
    .markdown-alert {
      margin-block: 1.25em;
      padding: 12px 16px;
      border-left: 4px solid var(--border-medium);
      background: var(--bg-surface);
      border-radius: 0 6px 6px 0;
    }
    .markdown-alert-title { display: flex; align-items: center; gap: 6px; font-weight: 600; margin-bottom: 4px; }
    .markdown-alert.markdown-alert-note { border-left-color: var(--accent-primary); background: ${isLight ? 'rgba(94, 106, 210, 0.08)' : 'rgba(94, 106, 210, 0.14)'}; }
    .markdown-alert.markdown-alert-tip { border-left-color: ${isLight ? '#15803D' : '#27A644'}; background: ${isLight ? 'rgba(21, 128, 61, 0.1)' : 'rgba(39, 166, 68, 0.14)'}; }
    .markdown-alert.markdown-alert-important { border-left-color: #A855F7; background: rgba(168, 85, 247, 0.12); }
    .markdown-alert.markdown-alert-warning { border-left-color: ${isLight ? '#B45309' : '#F5A623'}; background: ${isLight ? 'rgba(180, 83, 9, 0.1)' : 'rgba(245, 166, 35, 0.12)'}; }
    .markdown-alert.markdown-alert-caution { border-left-color: ${isLight ? '#DC2626' : '#F2555A'}; background: ${isLight ? 'rgba(220, 38, 38, 0.1)' : 'rgba(242, 85, 90, 0.12)'}; }
  </style>
</head>
<body>
  <main class="markdown-container">
    ${renderedContent}
  </main>
</body>
</html>`;

  // 封裝為 text/html Blob 資料流並建立暫態 URL
  const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  // 建立暫態連結節點並自動觸發下載流程
  const link = document.createElement('a');
  link.href = url;
  link.download = finalFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // 延遲釋放 Object URL 資源以確保瀏覽器順利完成讀取
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 對文字字串進行 HTML 特殊符號跳脫處理，防止字串注入破壞標籤結構。
 *
 * @param text 欲跳脫處理之純文字字串
 * @returns 跳脫後的 HTML 安全字串
 */
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
