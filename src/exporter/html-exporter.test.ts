/// <reference types="node" />
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportHtml } from './html-exporter';
import { setPreviewBaseCssOverride, setPrintCssOverride } from '../themes/base-css';
import { THEME_FONT_URLS } from '../themes/registry';

const previewCss = readFileSync(resolve('src/styles/preview.css'), 'utf-8');
const printCss = readFileSync(resolve('src/styles/print.css'), 'utf-8');
const mujiCss = readFileSync(resolve('src/styles/themes/muji.css'), 'utf-8');
const editorialCss = readFileSync(resolve('src/styles/themes/editorial.css'), 'utf-8');
const technicalCss = readFileSync(resolve('src/styles/themes/technical.css'), 'utf-8');
const nightCss = readFileSync(resolve('src/styles/themes/night.css'), 'utf-8');

describe('HTML Exporter (exportHtml 單一來源與主題一致性)', () => {
  let createdBlob: Blob | null = null;
  let clickedLink: HTMLAnchorElement | null = null;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    createdBlob = null;
    clickedLink = null;
    setPreviewBaseCssOverride(previewCss);
    setPrintCssOverride(printCss);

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
    setPreviewBaseCssOverride(null);
    setPrintCssOverride(null);
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('淺色預設主題下匯出 HTML，應含 class="light"、data-doc-theme="default"、無外部字型連結且內嵌 print 規則', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h1>測試標題</h1><p>內文說明</p>';

    exportHtml(container, '測試文件', 'light');

    expect(clickedLink?.download).toBe('測試文件.html');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('<html lang="zh-TW" class="light" data-doc-theme="default">');
    expect(htmlText).toContain('background-color: var(--doc-bg);');
    expect(htmlText).toContain('--doc-bg: #FFFFFF;');
    expect(htmlText).toContain('@media print');
    expect(htmlText).not.toContain('fonts.googleapis.com');
    expect(htmlText).not.toContain('font-weight: 380');
    expect(htmlText).toContain('--doc-body-weight: 400;');
  });

  it('深色預設主題下匯出 HTML，應含 class="dark"、深色 token 且統一字重 400（無 380）', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h1>深色標題</h1>';

    exportHtml(container, '深色文件.html', 'dark');

    expect(clickedLink?.download).toBe('深色文件.html');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('<html lang="zh-TW" class="dark" data-doc-theme="default">');
    expect(htmlText).toContain('--doc-bg: #010102;');
    expect(htmlText).toContain('--pele-bg: var(--doc-mermaid-bg);');
    expect(htmlText).toContain('--pele-fg: var(--doc-heading-fg);');
    expect(htmlText).toContain('--pele-surface: var(--doc-surface-elevated);');
    expect(htmlText).not.toContain('font-weight: 380');
    expect(htmlText).not.toContain('fonts.googleapis.com');
  });

  it('未顯式指定主題時，應依據 DOM 根節點狀態自動解析極性', async () => {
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

  it('4 套新主題匯出 HTML：字型 link 與 registry 一致、夜讀內嵌白底 print 覆寫、圖表字體鎖定系統 sans', async () => {
    const container = document.createElement('div');
    container.innerHTML = '<h1>標題</h1><blockquote>引用</blockquote>';

    const cases = [
      { id: 'muji' as const, name: '無印紙感', polarity: 'light' as const, css: mujiCss, fontUrl: THEME_FONT_URLS.sansSerifPack, token: '#FAF8F2' },
      { id: 'editorial' as const, name: '出版襯線', polarity: 'light' as const, css: editorialCss, fontUrl: THEME_FONT_URLS.editorialSerifPack, token: '38ic' },
      { id: 'technical' as const, name: '技術文件', polarity: 'light' as const, css: technicalCss, fontUrl: null, token: '#0969DA' },
      { id: 'night' as const, name: '夜讀', polarity: 'dark' as const, css: nightCss, fontUrl: THEME_FONT_URLS.sansSerifPack, token: '#1C1D20' },
    ];

    for (const tc of cases) {
      exportHtml(container, `${tc.id}.html`, {
        chromeTheme: 'light',
        snapshot: {
          id: tc.id,
          name: tc.name,
          polarity: tc.polarity,
          css: tc.css,
          fontUrl: tc.fontUrl,
        },
      });
      const htmlText = await (createdBlob as Blob).text();
      expect(htmlText).toContain(`data-doc-theme="${tc.id}"`);
      expect(htmlText).toContain(`class="${tc.polarity}"`);
      expect(htmlText).toContain(tc.token);
      expect(htmlText).toContain('@media print');
      expect(htmlText).toContain('--doc-bg: #FFFFFF !important;');
      expect(htmlText).toContain('--pele-font: var(--doc-font-sans-system);');
      expect(htmlText).toContain('--pele-font-mono: var(--doc-font-mono-system);');
      expect(htmlText).toContain('--mermaid-fontFamily: var(--doc-font-sans-system);');
      expect(htmlText).not.toContain('font-weight: 380');

      if (tc.fontUrl) {
        const escapedUrl = tc.fontUrl.replace(/&/g, '&amp;');
        expect(htmlText).toContain(`href="${escapedUrl}"`);
        expect(htmlText).toContain('crossorigin="anonymous"');
      } else {
        expect(htmlText).not.toContain('fonts.googleapis.com');
      }
    }
  });

  it('當單一來源樣式萃取失敗時，應拋出例外而非靜默匯出無樣式檔案', () => {
    setPreviewBaseCssOverride(null);
    setPrintCssOverride(null);
    const container = document.createElement('div');
    container.innerHTML = '<p>無樣式測試</p>';

    expect(() => exportHtml(container, '失敗測試', 'light')).toThrow(/doc-base-css/);
  });

  it('當渲染內容包含 KaTeX 數學公式時，匯出 HTML 應自動注入與 package.json 版本一致之 KaTeX CDN 樣式表連結', async () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf-8')) as {
      dependencies: Record<string, string>;
    };
    const installedKatexVersion = pkg.dependencies.katex.replace(/^[~^]/, '');

    const container = document.createElement('div');
    container.innerHTML = '<p>公式：<span class="katex"><span class="katex-html">E = mc^2</span></span></p>';

    exportHtml(container, '數學文件');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain(
      `https://cdn.jsdelivr.net/npm/katex@${installedKatexVersion}/dist/katex.min.css`
    );
    expect(htmlText).toContain('.katex-display-wrapper');
    expect(htmlText).toContain('.katex .katex-mathml');
  });

  it('當渲染內容包含官方 Mermaid Fallback 圖表時，匯出 HTML 應完整保留 SVG 與寬度規則', async () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="mermaid-wrapper"><div class="mermaid-diagram rendered" data-renderer="mermaid-fallback" data-theme="dark"><svg class="mermaid mermaid-zenuml" data-theme="dark"><text>OrderService</text></svg></div></div>';

    exportHtml(container, '圖表文件', 'dark');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('mermaid-zenuml');
    expect(htmlText).toContain('OrderService');
    expect(htmlText).toMatch(/\.markdown-body\s+\.mermaid-wrapper\s+\.mermaid-diagram\s*\{\s*width:\s*100%;\s*\}/);
  });

  it('匯出 HTML 應保留單一來源之常駐連結底線、.table-wrapper、tabular-nums 與中英自動留白規則', async () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="table-wrapper" tabindex="0" role="region" aria-label="資料表格"><table><thead><tr><th>排名</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>';

    exportHtml(container, '排版測試', 'light');
    const htmlText = await (createdBlob as Blob).text();
    expect(htmlText).toContain('text-decoration-color: var(--doc-link-underline);');
    expect(htmlText).toContain('.table-wrapper {');
    expect(htmlText).toContain('font-variant-numeric: tabular-nums;');
    expect(htmlText).toContain('text-autospace: normal;');
    expect(htmlText).toContain('text-spacing-trim: normal;');
    expect(htmlText).toContain('text-autospace: no-autospace;');
    expect(htmlText).toContain('text-spacing-trim: space-all;');
  });
});
