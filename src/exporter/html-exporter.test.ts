// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { exportHtml } from './html-exporter';

describe('HTML Exporter (exportHtml)', () => {
  let createdBlob: Blob | null = null;
  let clickedLink: HTMLAnchorElement | null = null;
  let originalCreateObjectURL: any;
  let originalRevokeObjectURL: any;

  beforeEach(() => {
    createdBlob = null;
    clickedLink = null;

    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn((blob: Blob) => {
      createdBlob = blob;
      return 'blob:mock-url';
    });
    URL.revokeObjectURL = vi.fn();

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedLink = this;
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('淺色主題下匯出 HTML，應包含 class="light" 與淺色 Design Tokens', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h1>測試標題</h1><p>內文說明</p>';

    exportHtml(container, '測試文件', 'light');

    expect(clickedLink).not.toBeNull();
    expect(clickedLink?.download).toBe('測試文件.html');
    expect(createdBlob).not.toBeNull();

    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('<html lang="zh-TW" class="light">');
    expect(htmlText).toContain('color-scheme: light;');
    expect(htmlText).toContain('--bg-app: #FFFFFF');
    expect(htmlText).toContain('--bg-surface: #F5F6F7');
    expect(htmlText).toContain('--text-primary: #08090A');
    expect(htmlText).toContain('--ondine-bg: #F5F6F7');
    expect(htmlText).toContain('--ondine-fg: #08090A');
    expect(htmlText).toContain('測試標題');
  });

  it('深色主題下匯出 HTML，應包含 class="dark" 與深色 Design Tokens', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h1>深色標題</h1>';

    exportHtml(container, '深色文件.html', 'dark');

    expect(clickedLink?.download).toBe('深色文件.html');
    expect(createdBlob).not.toBeNull();

    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('<html lang="zh-TW" class="dark">');
    expect(htmlText).toContain('color-scheme: dark;');
    expect(htmlText).toContain('--bg-app: #010102');
    expect(htmlText).toContain('--bg-surface: #0F1011');
    expect(htmlText).toContain('--text-primary: #F7F8F8');
    expect(htmlText).toContain('--ondine-bg: #0F1011');
    expect(htmlText).toContain('--ondine-fg: #F7F8F8');
  });

  it('未顯式指定主題時，應依據 DOM 根節點狀態自動解析主題', async () => {
    document.documentElement.className = 'light';
    const container = document.createElement('div');
    container.innerHTML = '<p>自動偵測淺色</p>';

    exportHtml(container, '自動文件');
    const lightHtml = await (createdBlob as Blob).text();
    expect(lightHtml).toContain('class="light"');

    document.documentElement.className = 'dark';
    exportHtml(container, '自動文件');
    const darkHtml = await (createdBlob as Blob).text();
    expect(darkHtml).toContain('class="dark"');
  });

  it('當渲染內容包含 KaTeX 數學公式時，匯出 HTML 應自動注入 KaTeX 樣式表連結', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>公式：<span class="katex"><span class="katex-html">E = mc^2</span></span></p>';

    exportHtml(container, '數學文件');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('katex.min.css');
    expect(htmlText).toContain('.katex-display-wrapper');
    expect(htmlText).toContain('.katex .katex-mathml');

    // 驗證 .katex-display-wrapper 樣式區塊具備完整的大括號閉合，無語法截斷或嵌套錯誤
    expect(htmlText).toMatch(/\.katex-display-wrapper\s*\{[^}]*overflow-x:\s*auto;\s*\}/);
  });

  it('當渲染內容包含官方 Mermaid Fallback 圖表時，匯出 HTML 應完整保留 SVG 與寬度規則', async () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="mermaid-wrapper"><div class="mermaid-diagram rendered" data-renderer="mermaid-fallback" data-theme="dark"><svg class="mermaid mermaid-zenuml" data-theme="dark"><text>OrderService</text></svg></div></div>';

    exportHtml(container, '圖表文件', 'dark');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('mermaid-zenuml');
    expect(htmlText).toContain('OrderService');
    expect(htmlText).toContain('.mermaid-wrapper .mermaid-diagram { width: 100%; }');
  });

  it('匯出 HTML 應啟用全寬容器、.table-wrapper、tabular-nums 與深淺雙主題表格變數', async () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="table-wrapper" tabindex="0" role="region" aria-label="資料表格"><table><thead><tr><th>排名</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>';

    exportHtml(container, '表格淺色', 'light');
    const lightHtml = await (createdBlob as Blob).text();
    expect(lightHtml).toContain('max-inline-size: 100%;');
    expect(lightHtml).toContain('.table-wrapper {');
    expect(lightHtml).toContain('font-variant-numeric: tabular-nums;');
    expect(lightHtml).toContain('--table-bg: #FFFFFF;');
    expect(lightHtml).toContain('--table-header-bg: #F5F6F7;');
    expect(lightHtml).toContain('--table-row-stripe: rgba(0, 0, 0, 0.02);');

    exportHtml(container, '表格深色', 'dark');
    const darkHtml = await (createdBlob as Blob).text();
    expect(darkHtml).toContain('--table-bg: #0F1011;');
    expect(darkHtml).toContain('--table-header-bg: #141516;');
    expect(darkHtml).toContain('--table-row-stripe: rgba(255, 255, 255, 0.025);');
  });

  it('匯出 HTML 應同步中英自動留白、標點擠壓、重設規則與深淺主題正文字重（淺色 400 / 深色 380）', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h2>章節</h2><p>內文 128&nbsp;GB</p>';

    exportHtml(container, '排版淺色', 'light');
    const lightHtml = await (createdBlob as Blob).text();
    expect(lightHtml).toContain('text-autospace: normal;');
    expect(lightHtml).toContain('text-spacing-trim: normal;');
    expect(lightHtml).toContain('text-autospace: no-autospace;');
    expect(lightHtml).toContain('text-spacing-trim: space-all;');
    expect(lightHtml).toContain('font-weight: 400;');
    expect(lightHtml).not.toContain('font-weight: 380;');

    exportHtml(container, '排版深色', 'dark');
    const darkHtml = await (createdBlob as Blob).text();
    expect(darkHtml).toContain('text-autospace: normal;');
    expect(darkHtml).toContain('text-spacing-trim: normal;');
    expect(darkHtml).toContain('text-autospace: no-autospace;');
    expect(darkHtml).toContain('text-spacing-trim: space-all;');
    expect(darkHtml).toContain('font-weight: 380;');
  });
});
