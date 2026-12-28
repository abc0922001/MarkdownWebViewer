/**
 * PNG 圖片匯出模組 (PNG Exporter)
 *
 * 透過依需求動態載入 `html-to-image`，於離屏隔離沙盒中深層複製預覽內容並繪製 3x Retina 長圖。
 * 嚴格遵守單一來源架構：沙盒掛載與即時預覽完全相同之 `data-doc-theme` 與 `data-reading-mode`
 * 屬性，直接繼承 `preview.css` 與作用中文件主題 CSS，不再複製維護獨立色票或排版規則。
 */

import { getDocThemeDefinition, resolveDocThemePolarity, type DocThemeId } from '../themes/registry';
import { getActiveThemeSnapshot, waitForFontsWithTimeout, type ActiveThemeSnapshot } from '../themes/manager';

export interface PngExportOptions {
  /** 文件標題與下載檔名基準，預設為 'Untitled' */
  title?: string;
  /** 介面明暗狀態（'dark' | 'light'），用於 'default' 主題解析極性 */
  theme?: 'dark' | 'light';
  /** 一致之不可變文件主題原子快照（若省略則讀取目前作用中快照） */
  snapshot?: ActiveThemeSnapshot;
  /** 圖片寬度（像素數值如 412、834、1200，或 'auto' 自適應目前預覽視窗寬度），預設為 'auto' */
  width?: number | 'auto';
  /** 繪圖像素倍率（Device Pixel Ratio），預設為 3（3x 超高解析度） */
  pixelRatio?: number;
  /** 自訂日期時間物件（供測試與時間戳記格式化使用），預設為 new Date() */
  date?: Date;
  /** 字型等待逾時毫秒數，預設 3000ms（離線環境不阻塞匯出） */
  fontTimeoutMs?: number;
}

/**
 * 將 Date 物件格式化為年月日時分秒時間戳記字串（YYYYMMDD-HHmmss）。
 *
 * @param date 欲格式化之 Date 物件，預設為目前時間
 * @returns 格式化之時間戳記字串（例如：'20260908-192735'）
 */
export function formatTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

/**
 * 依據原始文件名稱與時間戳記生成符合規範之 PNG 下載檔名。
 *
 * @param title 原始標題或檔名
 * @param date 欲標註之日期時間物件，預設為目前時間
 * @returns 符合規範之 PNG 檔案名稱
 */
export function formatPngFilename(title: string, date: Date = new Date()): string {
  const cleanTitle = title.trim();
  const baseName = cleanTitle.replace(/\.[^/.]+$/, '').trim() || 'Untitled';
  const timestamp = formatTimestamp(date);
  return `${baseName}-${timestamp}.png`;
}

/**
 * 產生隔離沙盒專屬之最小防截斷與防捲軸覆寫樣式。
 *
 * 主題色彩、字體、字級、行高、版心與表格／引用造型一律由單一來源 `preview.css` 與
 * `[data-doc-theme]` 主題樣式驅動，本函式僅負責消除靜態長圖不需要的捲軸與 overflow 裁切。
 *
 * @param isMobileOrTablet 是否為手機（<=500px）或平板（501..850px）固定寬度模式
 * @returns 離屏沙盒最小覆寫 CSS 字串
 */
export function buildExportSandboxStyles(isMobileOrTablet: boolean): string {
  return `
    .png-export-sandbox,
    .png-export-sandbox * {
      scrollbar-width: none !important;
      -ms-overflow-style: none !important;
      box-sizing: border-box !important;
    }
    .png-export-sandbox *::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
    }
    .png-export-sandbox .table-wrapper {
      overflow: visible !important;
    }
    .png-export-sandbox pre {
      white-space: pre-wrap !important;
      word-break: break-word !important;
      overflow-wrap: anywhere !important;
      overflow: visible !important;
    }
    .png-export-sandbox pre code {
      white-space: pre-wrap !important;
      word-break: break-word !important;
      overflow-wrap: anywhere !important;
    }
    .png-export-sandbox .mermaid-wrapper,
    .png-export-sandbox .mermaid-wrapper .mermaid-diagram,
    .png-export-sandbox .katex-display-wrapper {
      overflow: visible !important;
    }
    .png-export-sandbox .mermaid-wrapper svg {
      max-width: 100% !important;
      height: auto !important;
    }
    ${isMobileOrTablet ? '' : `
    .png-export-sandbox .table-wrapper {
      margin-block: 0 !important;
      padding: 0 !important;
      border: none !important;
      border-radius: 0 !important;
      background: transparent !important;
    }
    .png-export-sandbox table {
      margin-block: 1.5em !important;
      border: var(--doc-table-outer-border) !important;
      border-radius: var(--doc-table-radius) !important;
      overflow: hidden !important;
    }`}
  `;
}

/**
 * 依據沙盒元素計算後之背景色決定匯出圖檔背景（若未載入樣式表則回退至極性預設色）。
 *
 * @param sandbox 已掛載至 DOM 且設定 `data-doc-theme` 之沙盒元素
 * @param polarity 目前主題實際極性
 * @param docThemeId 文件主題識別碼
 * @returns 有效之背景色彩字串
 */
function resolveSandboxBackgroundColor(
  sandbox: HTMLElement,
  polarity: 'dark' | 'light',
  docThemeId: DocThemeId
): string {
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(sandbox).backgroundColor;
    if (computed && computed !== 'transparent' && computed !== 'rgba(0, 0, 0, 0)') {
      return computed;
    }
  }
  const def = getDocThemeDefinition(docThemeId);
  if (docThemeId === 'default') {
    return polarity === 'light' ? '#FFFFFF' : '#010102';
  }
  return def.swatch.bg;
}

/**
 * 匯出包含完整預覽內容與當前文件主題樣式之高品質 PNG 長圖檔案。
 *
 * @param previewElement 包含已渲染 Markdown 與圖表之預覽 DOM 容器
 * @param options PNG 匯出配置選項
 * @throws 當轉換過程發生錯誤或 DOM 無法解析時拋出例外
 */
export async function exportPng(
  previewElement: HTMLElement,
  options: PngExportOptions = {}
): Promise<void> {
  const isDomDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const chromeTheme = options.theme ?? (isDomDark ? 'dark' : 'light');
  const snapshot = options.snapshot ?? getActiveThemeSnapshot();
  const docThemeId = snapshot.id;
  const polarity = resolveDocThemePolarity(docThemeId, chromeTheme);
  const pixelRatio = options.pixelRatio ?? 3;
  const requestedWidth = options.width ?? 'auto';
  const finalFilename = formatPngFilename(options.title ?? 'Untitled', options.date);

  const targetWidth = typeof requestedWidth === 'number'
    ? requestedWidth
    : Math.max(320, previewElement.offsetWidth || previewElement.clientWidth || 860);

  const isMobile = targetWidth <= 500;
  const isTablet = targetWidth > 500 && targetWidth <= 850;
  const readingMode = isMobile ? 'mobile' : (isTablet ? 'tablet' : 'auto');
  const padding = isMobile ? '20px 16px' : (isTablet ? '32px 28px' : '36px 36px');

  // 建立隔離沙盒容器，掛載與預覽完全一致之主題與閱讀模式屬性（單一來源繼承 preview.css）
  const sandbox = document.createElement('div');
  sandbox.className = `png-export-sandbox ${polarity}`;
  sandbox.setAttribute('data-doc-theme', docThemeId);
  if (readingMode !== 'auto') {
    sandbox.setAttribute('data-reading-mode', readingMode);
  }
  sandbox.style.cssText = `
    position: absolute;
    left: 0;
    top: 0;
    width: ${targetWidth}px;
    max-width: ${targetWidth}px;
    box-sizing: border-box;
    padding: ${padding};
    background-color: var(--doc-bg);
    color: var(--doc-fg);
    z-index: -9999;
    visibility: visible;
    pointer-events: none;
    margin: 0;
  `;

  // 深度複製預覽節點，保留 .markdown-body 類別與主題屬性，並移除 id 避免 DOM 衝突
  const clone = previewElement.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.classList.add('markdown-body');
  clone.setAttribute('data-doc-theme', docThemeId);
  clone.style.cssText = `
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    box-sizing: border-box !important;
    background-color: transparent !important;
    overflow: visible !important;
  `;

  // 僅注入最小防截斷覆寫（若環境未掛載 active-doc-theme 則一併附上快照 CSS）
  const styleEl = document.createElement('style');
  const liveThemeStyle = document.getElementById('active-doc-theme');
  const needsInlineThemeCss =
    snapshot.css.length > 0 && (!liveThemeStyle || liveThemeStyle.textContent !== snapshot.css);
  styleEl.textContent =
    (needsInlineThemeCss ? `${snapshot.css}\n` : '') +
    buildExportSandboxStyles(isMobile || isTablet);

  sandbox.appendChild(clone);
  sandbox.appendChild(styleEl);
  document.body.appendChild(sandbox);

  try {
    // 等待進行中字型與 document.fonts.ready 完成，並設定逾時上限防離線卡住
    await waitForFontsWithTimeout(options.fontTimeoutMs ?? 3000);

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      await new Promise<void>((r) => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            setTimeout(r, 40);
          });
        });
      });
    }

    const backgroundColor = resolveSandboxBackgroundColor(sandbox, polarity, docThemeId);
    const { toBlob, toPng } = await import('html-to-image');

    const renderConfig = {
      width: targetWidth,
      pixelRatio,
      backgroundColor,
      type: 'image/png' as const,
    };

    let downloadUrl: string;
    let shouldRevoke = false;

    try {
      const blob = await toBlob(sandbox, renderConfig);
      if (blob) {
        downloadUrl = URL.createObjectURL(blob);
        shouldRevoke = true;
      } else {
        downloadUrl = await toPng(sandbox, renderConfig);
      }
    } catch {
      downloadUrl = await toPng(sandbox, renderConfig);
    }

    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = finalFilename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    if (shouldRevoke) {
      setTimeout(() => {
        URL.revokeObjectURL(downloadUrl);
      }, 1000);
    }
  } catch (err) {
    console.error('[PNG Exporter] 匯出圖片過程發生錯誤:', err);
    throw err;
  } finally {
    if (sandbox.parentNode) {
      sandbox.parentNode.removeChild(sandbox);
    }
  }
}
