// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  stripKatexLegacyFontSources,
  validatePwaBuildArtifacts,
  DEFAULT_MAX_PRECACHE_FILE_BYTES,
} from './build-guards';
import {
  notifyLazyFeatureLoadFailure,
  markLazyFeatureLoaded,
  resetLazyFeatureNoticesForTest,
  classifyLazyLoadError,
  isDynamicImportError,
  getDocThemeErrorToast,
  PNG_EXPORT_ERROR_TOASTS,
} from './lazy-notice';
import * as versionModule from './version';
import * as toastModule from './toast';

/** 建立合法之測試 Precache 清單與產物對照表 */
function createValidArtifactFixture() {
  const precacheFiles = [
    'apple-touch-icon.png',
    'favicon.svg',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'robots.txt',
    'index.html',
    'manifest.webmanifest',
    'registerSW.js',
    'assets/index-aaa.js',
    'assets/codemirror-bundle-bbb.js',
    'assets/markdown-ccc.js',
    'assets/html-exporter-ddd.js',
    'assets/helpers-eee.js',
    'assets/rolldown-runtime-fff.js',
  ];
  const swContent = `e.precacheAndRoute([${precacheFiles.map((url) => `{url:"${url}",revision:"x"}`).join(',')}],{})`;
  const fileSizesByRelPath: Record<string, number> = Object.fromEntries(
    precacheFiles.map((url) => [url, 1024])
  );
  const distRelativeFiles = [
    ...precacheFiles,
    'assets/KaTeX_Main-Regular-123.woff2',
    'assets/pele-456.js',
    'assets/highlight-789.js',
  ];
  return { swContent, distRelativeFiles, fileSizesByRelPath };
}

describe('Build Guards (KaTeX WOFF2 剝除與 PWA Precache 完整性斷言)', () => {
  describe('stripKatexLegacyFontSources', () => {
    it('應剝除 .woff 與 .ttf fallback，僅保留 .woff2 來源並保持規則筆數一致', () => {
      const sample = [
        '@font-face{font-display:block;font-family:KaTeX_AMS;font-style:normal;font-weight:400;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2"),url(fonts/KaTeX_AMS-Regular.woff) format("woff"),url(fonts/KaTeX_AMS-Regular.ttf) format("truetype")}',
        '@font-face{font-display:block;font-family:KaTeX_Main;font-style:normal;font-weight:400;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2"),url(fonts/KaTeX_Main-Regular.woff) format("woff"),url(fonts/KaTeX_Main-Regular.ttf) format("truetype")}',
      ].join('');

      const result = stripKatexLegacyFontSources(sample);
      expect(result.match(/@font-face/g)?.length).toBe(2);
      expect(result).toContain('src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2")');
      expect(result).toContain('src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2")');
      expect(result).not.toMatch(/\.woff(?![0-9])/i);
      expect(result).not.toMatch(/\.ttf/i);
    });

    it('找不到任何 @font-face 時應直接拋錯（不得靜默略過）', () => {
      expect(() => stripKatexLegacyFontSources('.katex{display:inline-block}')).toThrow(
        /找不到任何 @font-face/
      );
    });

    it('任一 @font-face 缺少 .woff2 來源時應直接拋錯', () => {
      const noWoff2 =
        '@font-face{font-family:KaTeX_AMS;src:url(fonts/KaTeX_AMS-Regular.woff) format("woff"),url(fonts/KaTeX_AMS-Regular.ttf) format("truetype")}';
      expect(() => stripKatexLegacyFontSources(noWoff2)).toThrow(/缺少 \.woff2/);
    });

    it('@font-face 不含預期之 .woff/.ttf fallback 時應拋錯提醒確認上游格式變更', () => {
      const alreadyStripped =
        '@font-face{font-family:KaTeX_AMS;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2")}';
      expect(() => stripKatexLegacyFontSources(alreadyStripped)).toThrow(/未含預期之 \.woff\/\.ttf/);
    });
  });

  describe('validatePwaBuildArtifacts', () => {
    it('合法且無重複之 Precache 清單與 WOFF2-only 產物應通過驗證', () => {
      const fixture = createValidArtifactFixture();
      const result = validatePwaBuildArtifacts(fixture);
      expect(result.precacheUrls.length).toBe(15);
      expect(result.totalBytes).toBe(15 * 1024);
    });

    it('出現重複 Precache 項目時應拋錯', () => {
      const fixture = createValidArtifactFixture();
      fixture.swContent = fixture.swContent.replace(
        '{url:"robots.txt",revision:"x"}',
        '{url:"robots.txt",revision:"x"},{url:"robots.txt",revision:"x"}'
      );
      expect(() => validatePwaBuildArtifacts(fixture)).toThrow(/重複項目.*robots\.txt/);
    });

    it('遺漏 6 個核心靜態檔任一或缺少 html-exporter 時應拋錯', () => {
      const fixtureMissingIcon = createValidArtifactFixture();
      fixtureMissingIcon.swContent = fixtureMissingIcon.swContent.replace(
        ',{url:"favicon.svg",revision:"x"}',
        ''
      );
      expect(() => validatePwaBuildArtifacts(fixtureMissingIcon)).toThrow(/favicon\.svg/);

      const fixtureMissingHtmlExporter = createValidArtifactFixture();
      fixtureMissingHtmlExporter.swContent = fixtureMissingHtmlExporter.swContent.replace(
        ',{url:"assets/html-exporter-ddd.js",revision:"x"}',
        ''
      );
      expect(() => validatePwaBuildArtifacts(fixtureMissingHtmlExporter)).toThrow(/html-exporter/);
    });

    it('任何按需懶載入資產外洩至 Precache 時應拋錯', () => {
      const leakedItems = [
        'assets/all.generated-123.wasm',
        'assets/KaTeX_Main-Regular-123.woff2',
        'assets/katex-123.js',
        'assets/mermaid-123.js',
        'assets/pele-123.js',
        'assets/mermaid-fallback-core-123.js',
        'assets/highlight-123.js',
        'assets/png-exporter-123.js',
        'assets/html-to-image-123.js',
        'assets/doc-theme-muji-123.js',
      ];

      for (const item of leakedItems) {
        const fixture = createValidArtifactFixture();
        fixture.swContent = fixture.swContent.replace(
          '{url:"robots.txt",revision:"x"}',
          `{url:"robots.txt",revision:"x"},{url:"${item}",revision:"x"}`
        );
        fixture.fileSizesByRelPath[item] = 100;
        expect(() => validatePwaBuildArtifacts(fixture)).toThrow(/不應進入 Precache/);
      }
    });

    it('單檔超過 2 MiB 上限或 dist/ 殘留 .woff/.ttf 字型檔時應拋錯', () => {
      const oversized = createValidArtifactFixture();
      oversized.fileSizesByRelPath['assets/codemirror-bundle-bbb.js'] =
        DEFAULT_MAX_PRECACHE_FILE_BYTES + 1;
      expect(() => validatePwaBuildArtifacts(oversized)).toThrow(/超過上限/);

      const legacyFont = createValidArtifactFixture();
      legacyFont.distRelativeFiles.push('assets/KaTeX_Main-Regular-123.ttf');
      expect(() => validatePwaBuildArtifacts(legacyFont)).toThrow(/舊格式字型檔/);
    });
  });

  describe('Lazy Feature Offline Notice Throttle (lazy-notice.ts)', () => {
    beforeEach(() => {
      resetLazyFeatureNoticesForTest();
      vi.restoreAllMocks();
    });

    it('同一模組連續離線失敗僅首次顯示 Toast，連線恢復重置後才允許再次提示', () => {
      const toastSpy = vi.spyOn(toastModule, 'showToast').mockImplementation(() => {});

      expect(notifyLazyFeatureLoadFailure('katex')).toBe(true);
      expect(notifyLazyFeatureLoadFailure('katex')).toBe(false);
      expect(notifyLazyFeatureLoadFailure('katex')).toBe(false);
      expect(toastSpy).toHaveBeenCalledTimes(1);

      // 不同模組各自獨立節流
      expect(notifyLazyFeatureLoadFailure('highlight')).toBe(true);
      expect(notifyLazyFeatureLoadFailure('mermaid')).toBe(true);
      expect(toastSpy).toHaveBeenCalledTimes(3);

      // 恢復成功後重置旗標，若日後再次斷線失敗可重新提示 1 次
      markLazyFeatureLoaded('katex');
      expect(notifyLazyFeatureLoadFailure('katex')).toBe(true);
      expect(toastSpy).toHaveBeenCalledTimes(4);
    });

    it('mermaid-fallback 應獨立節流，且跨版動態匯入錯誤應優先顯示 stale-version 指引', () => {
      const toastSpy = vi.spyOn(toastModule, 'showToast').mockImplementation(() => {});
      vi.spyOn(versionModule, 'isAppUpdatePending').mockReturnValue(true);
      const origOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

      try {
        // 先標記 Pele (mermaid) 已失敗提示過，不應阻塞 mermaid-fallback
        expect(notifyLazyFeatureLoadFailure('mermaid')).toBe(true);
        expect(
          notifyLazyFeatureLoadFailure(
            'mermaid-fallback',
            new TypeError('Failed to fetch dynamically imported module: ./mermaid-fallback-zenuml.js')
          )
        ).toBe(true);
        expect(toastSpy).toHaveBeenLastCalledWith(
          expect.stringContaining('進階圖表備援引擎'),
          'info',
          6000
        );

        // 連續失敗仍維持單次 Toast
        expect(notifyLazyFeatureLoadFailure('mermaid-fallback')).toBe(false);
        expect(toastSpy).toHaveBeenCalledTimes(2);

        markLazyFeatureLoaded('mermaid-fallback');
        expect(notifyLazyFeatureLoadFailure('mermaid-fallback')).toBe(true);
        expect(toastSpy).toHaveBeenCalledTimes(3);
      } finally {
        if (origOnLine) {
          Object.defineProperty(navigator, 'onLine', origOnLine);
        } else {
          Reflect.deleteProperty(navigator, 'onLine');
        }
      }
    });

    it('classifyLazyLoadError 應涵蓋跨瀏覽器訊息且 stale-version 優先於 offline', () => {
      const messages = [
        'Failed to fetch dynamically imported module: https://example.com/assets/png-exporter-old.js',
        'error loading dynamically imported module: https://example.com/assets/chunk.js',
        'Importing a module script failed.',
        'Unable to preload CSS for https://example.com/assets/style.css',
      ];

      for (const msg of messages) {
        const err = new TypeError(msg);
        expect(isDynamicImportError(err)).toBe(true);
        // stale-version 必須優先於 offline（新版 precache 已下載完成，離線重整也能套用新版）
        expect(classifyLazyLoadError(err, { isOnline: false, updatePending: true })).toBe('stale-version');
        expect(classifyLazyLoadError(err, { isOnline: true, updatePending: true })).toBe('stale-version');
        expect(classifyLazyLoadError(err, { isOnline: false, updatePending: false })).toBe('offline');
        expect(classifyLazyLoadError(err, { isOnline: true, updatePending: false })).toBe('module-load');
      }

      expect(isDynamicImportError(new Error('Canvas tainted'))).toBe(false);
      expect(classifyLazyLoadError(new Error('Canvas tainted'), { isOnline: false, updatePending: true })).toBe('runtime');
      expect(classifyLazyLoadError(undefined, { isOnline: false, updatePending: true })).toBe('runtime');

      expect(PNG_EXPORT_ERROR_TOASTS['stale-version'].message).toContain('重新整理頁面');
      expect(PNG_EXPORT_ERROR_TOASTS.offline.message).toContain('尚未快取');
      expect(PNG_EXPORT_ERROR_TOASTS.runtime.message).toBe('匯出 PNG 圖片失敗，請重試');
      expect(getDocThemeErrorToast('stale-version', '無印紙感').message).toContain('重新整理頁面');
      expect(getDocThemeErrorToast('offline', '無印紙感').message).toContain('連線後可重試');
    });
  });
});
