/**
 * 單一來源基礎與列印樣式萃取模組
 *
 * 正式建置由 `vite.config.ts` 之 `inlineCssPlugin` 將 `preview.css` 與 `print.css`
 * 分別獨立內嵌為 `<style id="doc-base-css">` 與 `<style id="doc-print-css">`，
 * 並於建置期自動斷言兩者皆存在且非空，杜絕壓縮器移除註解標記或 JS Bundle 雙份複製。
 * 執行期匯出器透過本模組直接讀取頁面中之同一份 CSS；若節點遺失立即拋出明確錯誤，
 * 絕不靜默產出無樣式之匯出檔。
 */

/** 正式建置內嵌之基礎預覽樣式表 DOM ID */
export const DOC_BASE_STYLE_ID = 'doc-base-css';
/** 正式建置內嵌之列印覆寫樣式表 DOM ID */
export const DOC_PRINT_STYLE_ID = 'doc-print-css';

/** 單元測試環境專用覆寫值（正式建置產物不會包含任何額外 CSS 字串） */
let previewBaseCssOverride: string | null = null;
let printCssOverride: string | null = null;

/** 快取已萃取之 CSS 字串，避免重複讀取 DOM */
let cachedPreviewBaseCss: string | null = null;
let cachedPrintCss: string | null = null;

/**
 * 覆寫或清除 `preview.css` 萃取結果（專供單元測試在無 Vite 建置產物之 JSDOM 環境注入真實樣式）。
 *
 * @param css 欲注入之原始 CSS 字串，傳入 null 還原預設行為
 */
export function setPreviewBaseCssOverride(css: string | null): void {
  previewBaseCssOverride = css;
  cachedPreviewBaseCss = null;
}

/**
 * 覆寫或清除 `print.css` 萃取結果（專供單元測試在 JSDOM 環境注入真實列印樣式）。
 *
 * @param css 欲注入之原始 CSS 字串，傳入 null 還原預設行為
 */
export function setPrintCssOverride(css: string | null): void {
  printCssOverride = css;
  cachedPrintCss = null;
}

/**
 * 自 DOM 中讀取指定 ID（正式建置）或 Vite dev 樣式節點（開發模式）之 CSS 內容。
 *
 * @param styleId 正式建置 `<style>` 節點 ID
 * @param devFileSuffix 開發環境 `<style data-vite-dev-id>` 結尾路徑
 * @returns CSS 字串；若找不到或為空則回傳 null
 */
function readStyleNode(styleId: string, devFileSuffix: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const prodEl = document.getElementById(styleId);
  if (prodEl && prodEl.textContent && prodEl.textContent.trim().length > 0) {
    return prodEl.textContent.trim();
  }

  const styles = document.querySelectorAll('style[data-vite-dev-id]');
  for (const styleEl of styles) {
    const devId = (styleEl.getAttribute('data-vite-dev-id') || '').replace(/\\/g, '/');
    if (devId.endsWith(devFileSuffix) && styleEl.textContent && styleEl.textContent.trim().length > 0) {
      return styleEl.textContent.trim();
    }
  }

  return null;
}

/**
 * 取得與即時預覽完全一致之基礎排版 CSS（單一來源 `src/styles/preview.css`）。
 *
 * @throws 當 `<style id="doc-base-css">` 遺失且無法自開發模式節點讀取時拋出明確錯誤
 * @returns 基礎排版 CSS 字串
 */
export function getPreviewBaseCss(): string {
  if (previewBaseCssOverride !== null) {
    return previewBaseCssOverride;
  }
  if (cachedPreviewBaseCss !== null) {
    return cachedPreviewBaseCss;
  }

  const extracted = readStyleNode(DOC_BASE_STYLE_ID, '/src/styles/preview.css');
  if (!extracted) {
    throw new Error(
      `[DocTheme] 無法萃取基礎預覽樣式（找不到 #${DOC_BASE_STYLE_ID} 節點），請確認建置外掛 inlineCssPlugin 正常運作。`
    );
  }

  cachedPreviewBaseCss = extracted;
  return extracted;
}

/**
 * 取得與即時預覽完全一致之列印高對比覆寫 CSS（單一來源 `src/styles/print.css`）。
 *
 * @throws 當 `<style id="doc-print-css">` 遺失且無法自開發模式節點讀取時拋出明確錯誤
 * @returns 列印覆寫 CSS 字串
 */
export function getPrintCss(): string {
  if (printCssOverride !== null) {
    return printCssOverride;
  }
  if (cachedPrintCss !== null) {
    return cachedPrintCss;
  }

  const extracted = readStyleNode(DOC_PRINT_STYLE_ID, '/src/styles/print.css');
  if (!extracted) {
    throw new Error(
      `[DocTheme] 無法萃取列印樣式（找不到 #${DOC_PRINT_STYLE_ID} 節點），請確認建置外掛 inlineCssPlugin 正常運作。`
    );
  }

  cachedPrintCss = extracted;
  return extracted;
}
