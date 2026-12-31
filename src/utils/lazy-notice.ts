/**
 * 按需懶載入模組錯誤分類與離線失敗單次提示節流模組
 *
 * 統一區分跨部署版本偏移（stale-version）、離線未快取（offline）、
 * 執行期動態匯入異常（module-load）與一般執行期錯誤（runtime）。
 * 當新版 Service Worker 已接管（`updatePending === true`）時，
 * `stale-version` 優先於 `offline`，因為新版 Precache 已下載完成，離線重新整理仍可套用新版。
 */

import { showToast } from './toast';
import { isAppUpdatePending } from './version';

/** 支援離線／跨版單次 Toast 節流提示之按需渲染功能鍵名 */
export type LazyFeatureKey = 'highlight' | 'katex' | 'mermaid' | 'mermaid-fallback';

/** 按需模組載入／執行失敗分類 */
export type LazyLoadErrorKind = 'stale-version' | 'offline' | 'module-load' | 'runtime';

/** 單則 Toast 通知規格 */
export interface ToastNoticeSpec {
  /** 提示訊息文字（純靜態字串或可信主題名稱模板） */
  readonly message: string;
  /** Toast 類型 */
  readonly type: 'success' | 'error' | 'info';
  /** 停留毫秒數 */
  readonly duration: number;
}

/** 動態匯入失敗之跨瀏覽器錯誤訊息特徵（Chromium / Firefox / Safari / Vite Preload） */
const DYNAMIC_IMPORT_ERROR_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
];

/** PNG 匯出各類錯誤之 Toast 規格查表 */
export const PNG_EXPORT_ERROR_TOASTS: Record<LazyLoadErrorKind, ToastNoticeSpec> = {
  'stale-version': {
    message: '偵測到新版本已發布，請先複製或匯出 Markdown 內容，再重新整理頁面後匯出圖片',
    type: 'error',
    duration: 6000,
  },
  offline: {
    message: '目前離線且尚未快取圖片匯出模組，請連線後再試',
    type: 'error',
    duration: 4500,
  },
  'module-load': {
    message: '載入圖片匯出模組失敗（可能已發布新版本或網路異常），請先複製目前內容後重新整理頁面再試',
    type: 'error',
    duration: 6000,
  },
  runtime: {
    message: '匯出 PNG 圖片失敗，請重試',
    type: 'error',
    duration: 2500,
  },
};

/** 各按需渲染模組對應之錯誤分類 Toast 規格查表 */
const LAZY_FEATURE_TOASTS: Record<LazyFeatureKey, Record<LazyLoadErrorKind, ToastNoticeSpec>> = {
  highlight: {
    'stale-version': {
      message: '偵測到新版本已發布，程式碼語法高亮模組無法載入；請先複製或匯出目前內容，再重新整理頁面以套用',
      type: 'info',
      duration: 6000,
    },
    offline: {
      message: '目前無法載入程式碼語法高亮模組，已暫以純文字顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
    'module-load': {
      message: '載入程式碼語法高亮模組失敗（可能已發布新版本或網路異常），已暫以純文字顯示；請先複製目前內容後重新整理頁面再試',
      type: 'info',
      duration: 6000,
    },
    runtime: {
      message: '目前無法載入程式碼語法高亮模組，已暫以純文字顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
  },
  katex: {
    'stale-version': {
      message: '偵測到新版本已發布，數學公式渲染模組無法載入；請先複製或匯出目前內容，再重新整理頁面以套用',
      type: 'info',
      duration: 6000,
    },
    offline: {
      message: '目前無法載入數學公式渲染模組，已暫以原始公式顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
    'module-load': {
      message: '載入數學公式渲染模組失敗（可能已發布新版本或網路異常），已暫以原始公式顯示；請先複製目前內容後重新整理頁面再試',
      type: 'info',
      duration: 6000,
    },
    runtime: {
      message: '目前無法載入數學公式渲染模組，已暫以原始公式顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
  },
  mermaid: {
    'stale-version': {
      message: '偵測到新版本已發布，圖表渲染引擎無法載入；請先複製或匯出目前內容，再重新整理頁面以套用',
      type: 'info',
      duration: 6000,
    },
    offline: {
      message: '目前無法載入圖表渲染引擎，已暫以原始語法顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
    'module-load': {
      message: '載入圖表渲染引擎失敗（可能已發布新版本或網路異常），已暫以原始語法顯示；請先複製目前內容後重新整理頁面再試',
      type: 'info',
      duration: 6000,
    },
    runtime: {
      message: '目前無法載入圖表渲染引擎，已暫以原始語法顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
  },
  'mermaid-fallback': {
    'stale-version': {
      message: '偵測到新版本已發布，進階圖表備援引擎無法載入；請先複製或匯出目前內容，再重新整理頁面以套用',
      type: 'info',
      duration: 6000,
    },
    offline: {
      message: '目前無法載入進階圖表備援引擎，部分圖表暫以錯誤框顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
    'module-load': {
      message: '載入進階圖表備援引擎失敗（可能已發布新版本或網路異常），請先複製目前內容後重新整理頁面再試',
      type: 'info',
      duration: 6000,
    },
    runtime: {
      message: '目前無法載入進階圖表備援引擎，部分圖表暫以錯誤框顯示；連線後將自動重試',
      type: 'info',
      duration: 3500,
    },
  },
};

/** 記錄各模組是否已提示過載入失敗（僅存於記憶體） */
const notifiedFlags: Record<LazyFeatureKey, boolean> = {
  highlight: false,
  katex: false,
  mermaid: false,
  'mermaid-fallback': false,
};

/**
 * 判斷例外是否屬於瀏覽器動態匯入或 Vite 預載資源失敗。
 *
 * @param error 捕捉到之未知例外物件
 * @returns 若符合動態模組載入失敗特徵則回傳 true
 */
export function isDynamicImportError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return DYNAMIC_IMPORT_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * 依例外內容、跨版待更新狀態與連線狀態分類按需模組失敗原因。
 *
 * 優先序：`runtime`（非動態匯入錯誤）→ `stale-version`（優先於 `offline`，
 * 因新版 Precache 已下載完成，離線重新整理亦可套用）→ `offline` → `module-load`。
 *
 * @param error 捕捉到之未知例外物件
 * @param context 目前瀏覽器連線與 Service Worker 更新狀態
 * @returns 精準錯誤分類鍵
 */
export function classifyLazyLoadError(
  error: unknown,
  context: { isOnline: boolean; updatePending: boolean }
): LazyLoadErrorKind {
  if (!isDynamicImportError(error)) return 'runtime';
  if (context.updatePending) return 'stale-version';
  if (!context.isOnline) return 'offline';
  return 'module-load';
}

/**
 * 讀取目前環境之連線狀態與 Service Worker 待更新狀態，並分類指定錯誤。
 *
 * @param error 捕捉到之未知例外物件
 * @returns 精準錯誤分類鍵
 */
export function classifyRuntimeLazyLoadError(error: unknown): LazyLoadErrorKind {
  return classifyLazyLoadError(error, {
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
    updatePending: isAppUpdatePending(),
  });
}

/**
 * 依據錯誤分類產生文件主題切換失敗之 Toast 規格。
 *
 * @param kind 錯誤分類鍵
 * @param themeName 文件主題顯示名稱（來自 `DOC_THEMES` 可信定義）
 * @returns 對應之 Toast 規格
 */
export function getDocThemeErrorToast(kind: LazyLoadErrorKind, themeName: string): ToastNoticeSpec {
  switch (kind) {
    case 'stale-version':
      return {
        message: `偵測到新版本已發布，無法載入主題「${themeName}」；請先複製或匯出目前內容，再重新整理頁面後切換`,
        type: 'error',
        duration: 6000,
      };
    case 'module-load':
      return {
        message: `無法載入主題「${themeName}」（可能已發布新版本或網路異常），請先複製目前內容後重新整理頁面再試`,
        type: 'error',
        duration: 6000,
      };
    case 'offline':
    case 'runtime':
      return {
        message: `無法載入主題「${themeName}」，已維持原主題；連線後可重試`,
        type: 'error',
        duration: 3500,
      };
  }
}

/**
 * 通知指定按需模組載入失敗；若先前已提示過且尚未恢復成功則靜默略過。
 *
 * 未傳入 `error` 時分類為 `'runtime'`，維持既有離線降級提示文案與單次 Toast 行為不變。
 *
 * @param key 發生載入失敗之按需功能識別鍵
 * @param error 可選之實際捕捉例外物件，用於區分跨版偏移與離線情境
 * @returns 本次是否實際觸發 Toast 提示
 */
export function notifyLazyFeatureLoadFailure(key: LazyFeatureKey, error?: unknown): boolean {
  if (notifiedFlags[key]) {
    return false;
  }
  notifiedFlags[key] = true;
  const kind = classifyRuntimeLazyLoadError(error);
  const spec = LAZY_FEATURE_TOASTS[key][kind];
  showToast(spec.message, spec.type, spec.duration);
  return true;
}

/**
 * 標記指定按需模組已成功載入，重置載入失敗提示旗標供未來異常時再度提示。
 *
 * @param key 已成功載入之按需功能識別鍵
 */
export function markLazyFeatureLoaded(key: LazyFeatureKey): void {
  notifiedFlags[key] = false;
}

/**
 * 重置所有按需模組載入失敗提示旗標（專供單元測試隔離環境使用）。
 */
export function resetLazyFeatureNoticesForTest(): void {
  notifiedFlags.highlight = false;
  notifiedFlags.katex = false;
  notifiedFlags.mermaid = false;
  notifiedFlags['mermaid-fallback'] = false;
}
