/**
 * 按需懶載入模組離線失敗單次提示節流模組
 *
 * 當訪客於離線環境首次觸發尚未快取之按需功能（程式碼高亮、KaTeX 公式、Mermaid 圖表）時，
 * 同一模組連續失敗僅跳出一次非侵入式提示 Toast，避免連續打字洗版；一旦連線恢復並載入成功即重置旗標。
 */

import { showToast } from './toast';

/** 支援離線載入節流提示之按需功能鍵名 */
export type LazyFeatureKey = 'highlight' | 'katex' | 'mermaid';

/** 各按需功能對應之離線降級提示訊息查表 */
const LAZY_OFFLINE_MESSAGES: Record<LazyFeatureKey, string> = {
  highlight: '目前無法載入程式碼語法高亮模組，已暫以純文字顯示；連線後將自動重試',
  katex: '目前無法載入數學公式渲染模組，已暫以原始公式顯示；連線後將自動重試',
  mermaid: '目前無法載入圖表渲染引擎，已暫以原始語法顯示；連線後將自動重試',
};

/** 記錄各模組是否已提示過離線載入失敗（僅存於記憶體） */
const notifiedFlags: Record<LazyFeatureKey, boolean> = {
  highlight: false,
  katex: false,
  mermaid: false,
};

/**
 * 通知指定按需模組離線載入失敗；若先前已提示過且尚未恢復成功則靜默略過。
 *
 * @param key 發生載入失敗之按需功能識別鍵
 * @returns 本次是否實際觸發 Toast 提示
 */
export function notifyLazyFeatureLoadFailure(key: LazyFeatureKey): boolean {
  if (notifiedFlags[key]) {
    return false;
  }
  notifiedFlags[key] = true;
  showToast(LAZY_OFFLINE_MESSAGES[key], 'info', 3500);
  return true;
}

/**
 * 標記指定按需模組已成功載入，重置離線失敗提示旗標供未來異常時再度提示。
 *
 * @param key 已成功載入之按需功能識別鍵
 */
export function markLazyFeatureLoaded(key: LazyFeatureKey): void {
  notifiedFlags[key] = false;
}

/**
 * 重置所有離線失敗提示旗標（專供單元測試隔離環境使用）。
 */
export function resetLazyFeatureNoticesForTest(): void {
  notifiedFlags.highlight = false;
  notifiedFlags.katex = false;
  notifiedFlags.mermaid = false;
}
