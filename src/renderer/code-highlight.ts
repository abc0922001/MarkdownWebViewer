/**
 * MarkdownWebViewer — Highlight.js 程式碼語法高亮按需非同步載入模組
 *
 * 設計重點：
 * 1. 將 `highlight.js/lib/common` 自核心 Markdown 解析器拆離，僅於預覽區出現帶語言標籤之
 *    程式碼區塊（`pre.hljs > code[data-hljs-lang]`）時才動態載入。
 * 2. 載入完成後同步註冊至 `markdown.ts` 供後續編輯零閃爍上色，並立即原地補上當前預覽色彩。
 * 3. 未知語言於載入後立即移除 `data-hljs-lang` 並維持純文字，不丟例外且不重複觸發載入。
 * 4. 載入失敗時立即清除進行中 Promise，不快取失敗狀態，確保連線恢復後下一次渲染可重試。
 */

import type { HLJSApi } from 'highlight.js';

/** Highlight.js 模組非同步載入函式型別 */
export type HighlightLoader = () => Promise<HLJSApi>;
/** Highlight.js 載入完成後之註冊回呼型別 */
export type HighlightReadyCallback = (hljs: HLJSApi) => void;

/** 預設 Highlight.js 動態載入器（獨立拆分至 highlight-*.js chunk） */
const defaultHighlightLoader: HighlightLoader = () =>
  import('highlight.js/lib/common').then((m) => m.default);

/** 快取之已載入 Highlight.js 實例 */
let highlighterInstance: HLJSApi | null = null;
/** 快取之進行中載入 Promise，防止並行重複請求 */
let highlighterPromise: Promise<HLJSApi> | null = null;
/** 目前使用之載入器函式（支援測試替換） */
let highlightLoader: HighlightLoader = defaultHighlightLoader;
/** 遞增渲染序號 Token，防禦快速連續編輯時之非同步競態條件 */
let currentRenderToken = 0;

/**
 * 查詢 Highlight.js 語法高亮模組是否已完成載入與註冊。
 *
 * @returns 已載入回傳 true，否則回傳 false
 */
export function isHighlighterLoaded(): boolean {
  return highlighterInstance !== null;
}

/**
 * 覆寫或還原 Highlight.js 動態載入器並重置快取狀態。
 *
 * 主要供單元測試模擬未載入狀態、未知語言降級與離線載入失敗重試。
 * 傳入 null 或省略參數時還原為預設 `import('highlight.js/lib/common')` 載入器。
 *
 * @param loader 自訂載入器函式，或 null 以還原預設載入器
 * @param onReset 可選之重置回呼（供呼叫端同步清除外部已註冊實例）
 */
export function setHighlightLoader(loader?: HighlightLoader | null, onReset?: () => void): void {
  highlightLoader = loader ?? defaultHighlightLoader;
  highlighterInstance = null;
  highlighterPromise = null;
  currentRenderToken++;
  onReset?.();
}

/**
 * 依需求非同步載入並回傳 Highlight.js 實例。
 *
 * 若載入過程拋出例外（例如離線首次使用且尚未快取），
 * 會立即清除 `highlighterPromise` 為 null，確保恢復連線後下一次渲染可重新載入。
 *
 * @param onHighlighterReady 載入完成後之可選回呼（供呼叫端注入至 `markdown.ts`，解除靜態匯入耦合）
 * @returns 已初始化之 Highlight.js API 實例
 */
export async function ensureCodeHighlighterLoaded(
  onHighlighterReady?: HighlightReadyCallback
): Promise<HLJSApi> {
  if (highlighterInstance) {
    onHighlighterReady?.(highlighterInstance);
    return highlighterInstance;
  }
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      try {
        const instance = await highlightLoader();
        highlighterInstance = instance;
        return instance;
      } catch (err) {
        highlighterPromise = null;
        throw err;
      }
    })();
  }
  const instance = await highlighterPromise;
  onHighlighterReady?.(instance);
  return instance;
}

/**
 * 掃描指定容器內尚待著色之程式碼區塊（`pre.hljs > code[data-hljs-lang]`），
 * 按需載入 Highlight.js 並原地補上語法色彩。
 *
 * 無論語言是否受支援皆會移除 `data-hljs-lang` 屬性：
 * - 支援之語言：就地替換為高亮 HTML，不需等待使用者下次編輯。
 * - 未知語言：保留原有純文字內容，不拋出例外且不重複觸發載入。
 *
 * @param container 包含程式碼區塊之預覽容器 DOM 元素
 * @param onHighlighterReady 載入完成後之可選回呼（供呼叫端註冊至 `markdown.ts`）
 * @param onLoadError 載入失敗時之可選回呼（回傳原始例外物件供呼叫端分類提示）
 * @returns 載入與著色完成（或遭更新任務取代）回傳 true；載入失敗時回傳 false
 */
export async function renderCodeHighlight(
  container: HTMLElement,
  onHighlighterReady?: HighlightReadyCallback,
  onLoadError?: (error: unknown) => void
): Promise<boolean> {
  const pendingNodes = container.querySelectorAll<HTMLElement>('pre.hljs > code[data-hljs-lang]');
  if (pendingNodes.length === 0) {
    return true;
  }

  const token = ++currentRenderToken;

  try {
    const hljs = await ensureCodeHighlighterLoaded(onHighlighterReady);
    if (token !== currentRenderToken) {
      return true;
    }

    pendingNodes.forEach((codeEl) => {
      const lang = (codeEl.getAttribute('data-hljs-lang') || '').trim();
      codeEl.removeAttribute('data-hljs-lang');

      if (!lang || !hljs.getLanguage(lang)) {
        return;
      }

      const rawCode = codeEl.textContent ?? '';
      try {
        codeEl.innerHTML = hljs.highlight(rawCode, {
          language: lang,
          ignoreIllegals: true,
        }).value;
      } catch {
        // 單一區塊著色異常時維持既有純文字內容，不影響其他區塊
      }
    });

    return true;
  } catch (err) {
    console.error('Highlight.js 載入失敗:', err);
    onLoadError?.(err);
    return false;
  }
}
