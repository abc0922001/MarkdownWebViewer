/// <reference types="node" />
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatTimestamp, formatPngFilename, buildExportSandboxStyles, exportPng } from './png-exporter';
import * as htmlToImage from 'html-to-image';
import { THEME_FONT_URLS } from '../themes/registry';

const mujiCss = readFileSync(resolve('src/styles/themes/muji.css'), 'utf-8');
const editorialCss = readFileSync(resolve('src/styles/themes/editorial.css'), 'utf-8');
const technicalCss = readFileSync(resolve('src/styles/themes/technical.css'), 'utf-8');
const nightCss = readFileSync(resolve('src/styles/themes/night.css'), 'utf-8');

vi.mock('html-to-image', () => ({
  toBlob: vi.fn(),
  toPng: vi.fn(),
}));

describe('PNG Exporter (png-exporter 單一來源沙盒)', () => {
  let createdBlob: Blob | null = null;
  let clickedLink: HTMLAnchorElement | null = null;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    createdBlob = null;
    clickedLink = null;

    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn((blob: Blob) => {
      createdBlob = blob;
      return 'blob:mock-png-url';
    });
    URL.revokeObjectURL = vi.fn();

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedLink = this;
    });

    vi.mocked(htmlToImage.toBlob).mockResolvedValue(new Blob(['mock-png-bytes'], { type: 'image/png' }));
    vi.mocked(htmlToImage.toPng).mockResolvedValue('data:image/png;base64,mockdata');
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('formatTimestamp & formatPngFilename', () => {
    const fixedDate = new Date(2026, 8, 8, 19, 27, 35);

    it('應將指定 Date 正確格式化為 YYYYMMDD-HHmmss 並補零', () => {
      expect(formatTimestamp(fixedDate)).toBe('20260908-192735');
      expect(formatTimestamp(new Date(2026, 0, 5, 4, 3, 9))).toBe('20260105-040309');
    });

    it('應剔除既有副檔名並附加時間戳記，空白標題回退 Untitled', () => {
      expect(formatPngFilename('Architecture.md', fixedDate)).toBe('Architecture-20260908-192735.png');
      expect(formatPngFilename('Report.html', fixedDate)).toBe('Report-20260908-192735.png');
      expect(formatPngFilename('   ', fixedDate)).toBe('Untitled-20260908-192735.png');
    });
  });

  describe('buildExportSandboxStyles', () => {
    it('僅產生最小防捲軸與防截斷覆寫，不重複維護字級、色票或 font-weight: 380', () => {
      const desktopCss = buildExportSandboxStyles(false);
      expect(desktopCss).toContain('scrollbar-width: none !important;');
      expect(desktopCss).toContain('overflow: visible !important;');
      expect(desktopCss).toContain('white-space: pre-wrap !important;');
      expect(desktopCss).toContain('border: var(--doc-table-outer-border) !important;');
      expect(desktopCss).not.toContain('font-weight: 380');
      expect(desktopCss).not.toContain('#010102');
      expect(desktopCss).not.toContain('#FAF8F2');

      const tabletMobileCss = buildExportSandboxStyles(true);
      expect(tabletMobileCss).toContain('scrollbar-width: none !important;');
      expect(tabletMobileCss).not.toContain('font-weight: 380');
    });
  });

  describe('exportPng', () => {
    it('5 套主題 × 3 寬度（auto / 834 / 412）均應正確掛載 data-doc-theme、data-reading-mode 與背景色，且完成後清除沙盒', async () => {
      const container = document.createElement('article');
      container.id = 'preview-content';
      container.innerHTML = '<h1>測試標題</h1><p>內文</p>';
      document.body.appendChild(container);

      const themes = [
        { id: 'default' as const, name: '預設（Linear）', polarity: 'auto' as const, css: '', fontUrl: null, bg: '#FFFFFF' },
        { id: 'muji' as const, name: '無印紙感', polarity: 'light' as const, css: mujiCss, fontUrl: THEME_FONT_URLS.sansSerifPack, bg: 'rgb(250, 248, 242)' },
        { id: 'editorial' as const, name: '出版襯線', polarity: 'light' as const, css: editorialCss, fontUrl: THEME_FONT_URLS.editorialSerifPack, bg: 'rgb(255, 252, 247)' },
        { id: 'technical' as const, name: '技術文件', polarity: 'light' as const, css: technicalCss, fontUrl: null, bg: 'rgb(255, 255, 255)' },
        { id: 'night' as const, name: '夜讀', polarity: 'dark' as const, css: nightCss, fontUrl: THEME_FONT_URLS.sansSerifPack, bg: 'rgb(28, 29, 32)' },
      ];
      const widths: Array<{ w: number | 'auto'; mode: string | null; pad: string }> = [
        { w: 'auto', mode: null, pad: '36px' },
        { w: 834, mode: 'tablet', pad: '32px 28px' },
        { w: 412, mode: 'mobile', pad: '20px 16px' },
      ];

      for (const theme of themes) {
        for (const spec of widths) {
          let capturedTheme = '';
          let capturedMode: string | null = null;
          let capturedCloneId: string | null = 'not-checked';
          let capturedPadding = '';

          vi.mocked(htmlToImage.toBlob).mockImplementationOnce((node) => {
            capturedTheme = node.getAttribute('data-doc-theme') || '';
            capturedMode = node.getAttribute('data-reading-mode');
            capturedPadding = node.style.padding;
            const clonedArticle = node.querySelector('article');
            capturedCloneId = clonedArticle ? clonedArticle.getAttribute('id') : null;
            return Promise.resolve(new Blob(['png'], { type: 'image/png' }));
          });

          await exportPng(container, {
            title: `${theme.id}`,
            theme: 'light',
            snapshot: {
              id: theme.id,
              name: theme.name,
              polarity: theme.polarity,
              css: theme.css,
              fontUrl: theme.fontUrl,
            },
            width: spec.w,
            date: new Date(2026, 8, 8, 19, 27, 35),
          });

          expect(capturedTheme).toBe(theme.id);
          expect(capturedMode).toBe(spec.mode);
          expect(capturedPadding).toBe(spec.pad);
          expect(capturedCloneId).toBeNull();
          expect(htmlToImage.toBlob).toHaveBeenLastCalledWith(
            expect.anything(),
            expect.objectContaining({
              pixelRatio: 3,
              backgroundColor: theme.bg,
              type: 'image/png',
            })
          );
          expect(document.querySelector('.png-export-sandbox')).toBeNull();
        }
      }

      expect(createdBlob).not.toBeNull();
      expect(clickedLink?.download).toBe('night-20260908-192735.png');
    });

    it('當 toBlob 回傳 null 時應無縫降級至 toPng', async () => {
      vi.mocked(htmlToImage.toBlob).mockResolvedValueOnce(null);
      vi.mocked(htmlToImage.toPng).mockResolvedValueOnce('data:image/png;base64,fallback-data');

      const container = document.createElement('div');
      container.innerHTML = '<p>降級測試</p>';
      document.body.appendChild(container);

      await exportPng(container, { title: 'FallbackDoc', theme: 'light' });
      expect(htmlToImage.toPng).toHaveBeenCalled();
      expect(clickedLink?.href).toBe('data:image/png;base64,fallback-data');
      expect(document.querySelector('.png-export-sandbox')).toBeNull();
    });

    it('深色預設主題匯出時背景應為 #010102 且保留官方 Mermaid Fallback SVG', async () => {
      document.documentElement.className = 'dark';
      const container = document.createElement('div');
      container.innerHTML =
        '<div class="mermaid-wrapper"><div class="mermaid-diagram rendered" data-renderer="mermaid-fallback"><svg class="mermaid mermaid-zenuml"><text>OrderService</text></svg></div></div>';
      document.body.appendChild(container);

      let hasSvg = false;
      vi.mocked(htmlToImage.toBlob).mockImplementationOnce((node) => {
        hasSvg = node.querySelector('svg.mermaid-zenuml')?.textContent === 'OrderService';
        return Promise.resolve(new Blob(['svg-png'], { type: 'image/png' }));
      });

      await exportPng(container, { title: 'DarkDoc', width: 834 });
      expect(hasSvg).toBe(true);
      expect(htmlToImage.toBlob).toHaveBeenLastCalledWith(
        expect.objectContaining({ className: expect.stringContaining('dark') }),
        expect.objectContaining({ backgroundColor: '#010102' })
      );
      expect(document.querySelector('.png-export-sandbox')).toBeNull();
      document.documentElement.className = 'light';
    });
  });
});
