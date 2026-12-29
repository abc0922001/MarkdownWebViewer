import { defineConfig, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'fs';
import { execSync } from 'child_process';
import { transform as transformCss } from 'lightningcss';

/** 讀取 package.json 取得專案語意化版本號 */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));

/** 取得目前 Git Commit 簡短雜湊（若無 Git 資訊則回退為空字串） */
let commitHash = '';
try {
  commitHash = execSync('git rev-parse --short HEAD').toString().trim();
} catch {
  commitHash = '';
}

/** 格式化當前建置時間戳記 (YYYY-MM-DD HH:mm) */
const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const buildTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

/** 正式建置獨立內嵌之單一來源樣式節點 ID（與 src/themes/base-css.ts 同步） */
const DOC_BASE_STYLE_ID = 'doc-base-css';
const DOC_PRINT_STYLE_ID = 'doc-print-css';

/**
 * 使用 LightningCSS 壓縮單一 CSS 檔案內容，確保產出與 Vite 預設壓縮規格一致且不依賴註解標記。
 *
 * @param filename 虛擬或真實檔案名稱（供錯誤訊息定位）
 * @param rawCss 原始 CSS 字串
 * @returns 壓縮完成之 CSS 字串
 */
function minifyCssString(filename: string, rawCss: string): string {
  const result = transformCss({
    filename,
    code: Buffer.from(rawCss),
    minify: true,
  });
  return result.code.toString();
}

/**
 * 自訂 Vite 外掛：於正式 build 模式將純 side-effect 匯入之 `preview.css` 與 `print.css`
 * 自綜合 CSS Bundle 清空，避免與 `inlineCssPlugin` 獨立內嵌之 `#doc-base-css` / `#doc-print-css` 重複。
 * （不影響 `dev` 模式與 `?raw` / `?inline` 匯入）
 *
 * @returns Vite 外掛實例物件
 */
function splitDocStylesPlugin(): Plugin {
  return {
    name: 'split-doc-styles',
    enforce: 'pre',
    apply: 'build',
    transform(_code, id) {
      if (id.includes('?')) return null;
      const cleanId = id.replace(/\\/g, '/');
      if (
        cleanId.endsWith('/src/styles/preview.css') ||
        cleanId.endsWith('/src/styles/print.css')
      ) {
        return { code: '', map: null };
      }
      return null;
    },
  };
}

/**
 * 自訂 Vite 外掛：於正式建置期間將綜合 CSS 內嵌至 `index.html`，
 * 並將 `preview.css` 與 `print.css` 分別獨立壓縮內嵌為 `<style id="doc-base-css">` 與 `<style id="doc-print-css">`，
 * 讓 HTML 匯出器直接讀取同一份樣式節點而不需在 JS Bundle 中重複打包一份。
 *
 * 建置期會自動斷言兩個節點皆存在且含必要核心規則，同時斷言 `index.html` 未殘留外部 Google Fonts 預載。
 *
 * @returns Vite 外掛實例物件
 */
function inlineCssPlugin(): Plugin {
  return {
    name: 'inline-css',
    enforce: 'post',
    transformIndexHtml(html, { bundle }) {
      let newHtml = html.replace(/%APP_VERSION%/g, pkg.version);
      if (!bundle) return newHtml;

      const baseCss = minifyCssString(
        'preview.css',
        readFileSync(new URL('./src/styles/preview.css', import.meta.url), 'utf-8')
      );
      const printCss = minifyCssString(
        'print.css',
        readFileSync(new URL('./src/styles/print.css', import.meta.url), 'utf-8')
      );

      for (const [fileName, file] of Object.entries(bundle)) {
        if (fileName.endsWith('.css') && file.type === 'asset' && typeof file.source === 'string') {
          const re = new RegExp(`<link[^>]+href="[^"]*${fileName.replace(/\./g, '\\.')}"[^>]*>`);
          if (re.test(newHtml)) {
            newHtml = newHtml.replace(
              re,
              `<style>${file.source}</style><style id="${DOC_BASE_STYLE_ID}">${baseCss}</style><style id="${DOC_PRINT_STYLE_ID}">${printCss}</style>`
            );
            delete bundle[fileName];
          }
        }
      }

      // 建置期自動斷言：單一來源節點必須存在且含核心規則，且不得殘留外部 Google Fonts 預載
      if (!newHtml.includes(`<style id="${DOC_BASE_STYLE_ID}">`) || !baseCss.includes('.markdown-body')) {
        throw new Error(
          `[inline-css] 建置斷言失敗：index.html 缺少必要之單一來源基礎樣式節點 #${DOC_BASE_STYLE_ID}`
        );
      }
      if (!newHtml.includes(`<style id="${DOC_PRINT_STYLE_ID}">`) || !printCss.includes('@media print')) {
        throw new Error(
          `[inline-css] 建置斷言失敗：index.html 缺少必要之單一來源列印樣式節點 #${DOC_PRINT_STYLE_ID}`
        );
      }
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(newHtml)) {
        throw new Error(
          '[inline-css] 建置斷言失敗：index.html 仍殘留外部 Google Fonts 連結，違反冷啟動零字型下載原則'
        );
      }

      return newHtml;
    },
  };
}

/**
 * Vite 專案建置與開發伺服器設定。
 */
export default defineConfig({
  // 維持相對路徑，確保於 GitHub Pages 子路徑部署時資源連結正確
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __COMMIT_HASH__: JSON.stringify(commitHash),
    __BUILD_TIME__: JSON.stringify(buildTime),
  },
  plugins: [
    splitDocStylesPlugin(),
    inlineCssPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'robots.txt'],
      manifest: {
        name: 'Markdown & Mermaid Web Viewer',
        short_name: 'Markdown Viewer',
        description: '基於 Linear 設計風格的純前端 Markdown 與 Mermaid 即時預覽工具，具備雙向捲動同步、AI 格式修復與多格式匯出功能。',
        theme_color: '#0F1011',
        background_color: '#0F1011',
        display: 'standalone',
        orientation: 'any',
        scope: './',
        start_url: './',
        lang: 'zh-TW',
        categories: ['utilities', 'productivity'],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,txt,woff,woff2,ttf,wasm}'],
        // 放寬預快取大小上限至 5MB，確保動態分割之大型 Ondine WASM 與 KaTeX 模組得以順利預先快取
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // 官方 mermaid Fallback Chunks 與按需文件主題 Chunks 排除於安裝期預快取外，改走執行期 CacheFirst
        globIgnores: ['**/mermaid-fallback-*.js', '**/doc-theme-*.js'],
        runtimeCaching: [
          {
            // 曾於連線狀態載入過之 Fallback Chunk 會被快取，供後續離線使用
            urlPattern: /\/assets\/mermaid-fallback-[^/?#]+\.js(?:\?.*)?$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mermaid-fallback-chunks',
              expiration: {
                maxEntries: 48,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 天
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            // 按需文件主題 CSS Chunk：首次切換才下載，快取後離線可再次切換
            urlPattern: /\/assets\/doc-theme-[^/?#]+\.js(?:\?.*)?$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'doc-theme-chunks',
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 天
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            // Google Fonts CSS2 樣式表（配合 crossorigin="anonymous" 僅快取 HTTP 200，避免快取失敗回應）
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-stylesheets',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 年
                purgeOnQuotaError: true,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            // Google Fonts WOFF2 字型切片（Noto Sans/Serif TC 單字重約 108 片，實測全主題唯一切片 236 筆，保留 800 筆餘裕）
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: {
                maxEntries: 800,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 年
                purgeOnQuotaError: true,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'esnext',
    outDir: 'dist',
    sourcemap: true,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: false,
        drop_debugger: true,
      },
    },
    // 關閉模組預先載入，避免初次載入時非同步自訂分包區塊被無差別提早載入
    modulePreload: false,
    rollupOptions: {
      output: {
        /**
         * 自訂 Rollup 程式碼分割（Code Splitting）策略。
         *
         * 將 CodeMirror 編輯器及其按鍵對應相依套件獨立打包為單一 Chunk，
         * 達成初次載入與延遲載入模組之清晰隔離。
         */
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/');
          // 按需文件主題 CSS Chunk：獨立分割為 doc-theme-<id>，排除於 precache 之外
          const docThemeMatch = normalizedId.match(/\/src\/styles\/themes\/([a-z0-9-]+)\.css(?:\?.*)?$/);
          if (docThemeMatch) {
            return `doc-theme-${docThemeMatch[1]}`;
          }
          // 官方 mermaid Fallback：核心、各圖表外掛與 ASCII 渲染器分別獨立成 mermaid-fallback-* Chunk
          if (
            normalizedId.includes('/node_modules/mermaid/') ||
            normalizedId.includes('/node_modules/@mermaid-js/')
          ) {
            if (normalizedId.includes('/ascii/')) {
              return 'mermaid-fallback-ascii';
            }
            const diagramMatch = normalizedId.match(/\/node_modules\/@mermaid-js\/diagram-([^/]+)\//);
            if (diagramMatch) {
              return `mermaid-fallback-${diagramMatch[1]}`;
            }
            return 'mermaid-fallback-core';
          }
          if (id.includes('preload-helper')) {
            return 'helpers';
          }
          if (id.includes('@codemirror') || id.includes('codemirror') || id.includes('w3c-keyname')) {
            return 'codemirror-bundle';
          }
          if (id.includes('katex')) {
            return 'katex';
          }
          if (
            normalizedId.includes('/node_modules/highlight.js/') ||
            normalizedId.endsWith('/src/renderer/code-highlight.ts')
          ) {
            return 'highlight';
          }
        },
      },
    },
  },
});
