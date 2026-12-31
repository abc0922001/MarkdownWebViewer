/**
 * MarkdownWebViewer — KaTeX 數學公式動態非同步渲染模組
 *
 * 遵循 Linear Design System 與極致冷啟動架構設計：
 * 1. 僅當預覽區掃描到 `.katex-math` 或 `.katex-math-block` 節點時才動態非同步載入 KaTeX 核心與 CSS。
 * 2. 具備遞增渲染序號 Token，防禦快速連續輸入時的非同步競態條件（Race Condition）。
 * 3. 內建純記憶體有界 LRU 快取（上限 512 筆，嚴格符合 Zero-Persistence），降低多公式文件打字重繪開銷。
 * 4. 內建錯誤邊界（Error Boundary）與載入失敗重置重試機制，不阻斷整體預覽且連線恢復後可重試。
 */

import type katexType from 'katex';

/** KaTeX 模組非同步載入函式型別 */
export type KatexLoader = () => Promise<typeof katexType>;

/** 預設 KaTeX 動態載入器（同步載入核心與 CSS） */
const defaultKatexLoader: KatexLoader = async () => {
  const [mod] = await Promise.all([
    import('katex'),
    import('katex/dist/katex.min.css'),
  ]);
  return (mod as { default?: typeof katexType }).default || mod;
};

/** 純記憶體公式 HTML LRU 快取筆數上限（嚴格零持久化，僅存於 JS Heap） */
const MAX_KATEX_CACHE_ENTRIES = 512;

/** 快取之 KaTeX 動態匯入模組實例 */
let katexModule: typeof katexType | null = null;
/** 快取之進行中載入 Promise，防止並行重複請求 */
let katexLoadingPromise: Promise<typeof katexType> | null = null;
/** 目前使用之 KaTeX 載入器（支援測試注入） */
let katexLoader: KatexLoader = defaultKatexLoader;
/** 純記憶體公式渲染結果 LRU 快取（Key 格式為 `inline:<formula>` 或 `block:<formula>`） */
const katexFormulaCache = new Map<string, string>();

/** 渲染序號 Token，用於競態條件（Race Condition）防禦，防止過期的非同步回呼覆蓋最新內容 */
let currentRenderToken = 0;

/**
 * 查詢 KaTeX 數學公式引擎是否已完成載入。
 *
 * @returns 已載入回傳 true，否則回傳 false
 */
export function isKatexLoaded(): boolean {
  return katexModule !== null;
}

/**
 * 覆寫或還原 KaTeX 動態載入器並重置載入快取狀態。
 *
 * 主要供單元測試驗證離線載入失敗後清除 Promise 與連線恢復重試行為。
 * 傳入 null 或省略參數時還原為預設載入器。
 *
 * @param loader 自訂載入器函式，或 null 以還原預設載入器
 */
export function setKatexLoader(loader?: KatexLoader | null): void {
  katexLoader = loader ?? defaultKatexLoader;
  katexModule = null;
  katexLoadingPromise = null;
  currentRenderToken++;
}

/**
 * 清空純記憶體 KaTeX 公式渲染快取（專供單元測試隔離環境使用）。
 */
export function clearKatexCacheForTest(): void {
  katexFormulaCache.clear();
}

/**
 * 取得目前純記憶體 KaTeX 公式渲染快取筆數（專供單元測試驗證上限淘汰機制）。
 *
 * @returns 目前快取項目數量
 */
export function getKatexCacheSizeForTest(): number {
  return katexFormulaCache.size;
}

/**
 * 對文字字串進行 HTML 特殊符號逸出處理，防止 XSS 與破壞標籤結構。
 *
 * @param str 欲處理之純文字字串
 * @returns 逸出後的 HTML 安全字串
 */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 依需求非同步載入 KaTeX 模組及其樣式表。
 *
 * 若模組已完成快取則直接回傳，避免重複載入；
 * 若載入過程拋出例外（例如離線首次使用），會立即清除 `katexLoadingPromise` 為 null 以便重試。
 *
 * @returns KaTeX 模組實例物件
 */
export async function getKatexInstance(): Promise<typeof katexType> {
  if (katexModule) {
    return katexModule;
  }
  if (!katexLoadingPromise) {
    katexLoadingPromise = (async () => {
      try {
        const instance = await katexLoader();
        katexModule = instance;
        return instance;
      } catch (err) {
        katexLoadingPromise = null;
        throw err;
      }
    })();
  }
  return katexLoadingPromise;
}

/**
 * 透過有界 LRU 快取取得或產生指定公式之 KaTeX HTML 字串。
 *
 * @param katex 已載入之 KaTeX 模組實例
 * @param formula 原始 LaTeX 公式字串
 * @param isDisplay 是否為獨立區塊展示模式
 * @returns KaTeX 渲染完成之 HTML 字串
 */
function renderFormulaWithCache(
  katex: typeof katexType,
  formula: string,
  isDisplay: boolean
): string {
  const cacheKey = `${isDisplay ? 'block' : 'inline'}:${formula}`;
  const cachedHtml = katexFormulaCache.get(cacheKey);
  if (cachedHtml !== undefined) {
    // 命中時重新寫入 Map 尾端以維持 LRU 最近使用順序
    katexFormulaCache.delete(cacheKey);
    katexFormulaCache.set(cacheKey, cachedHtml);
    return cachedHtml;
  }

  const html = katex.renderToString(formula, {
    displayMode: isDisplay,
    throwOnError: false,
    errorColor: '#F2555A',
    output: 'html',
  });

  if (katexFormulaCache.size >= MAX_KATEX_CACHE_ENTRIES) {
    const oldestKey = katexFormulaCache.keys().next().value;
    if (oldestKey !== undefined) {
      katexFormulaCache.delete(oldestKey);
    }
  }
  katexFormulaCache.set(cacheKey, html);
  return html;
}

/**
 * 掃描指定容器內部所有數學公式預留位置節點，並執行 KaTeX 渲染。
 *
 * 支援 `.katex-math`（行內公式）與 `.katex-math-block`（獨立區塊展示公式），
 * 讀取節點之 `data-math` 屬性還原原始 LaTeX 代碼並套用對應排版。
 * 輸出設定固定為 `output: 'html'`，防止 KaTeX 預設輸出 MathML 與 HTML 雙結構導致符號重複顯示。
 *
 * @param container 包含公式預留節點之父層 DOM 元素（如預覽容器）
 * @param onLoadError 載入 KaTeX 失敗時之可選回呼（僅於外層載入例外時觸發，不包含單一公式語法錯誤）
 * @returns 渲染流程是否順利完成之 Promise（若遭新渲染取代則回傳 true；載入失敗時回傳 false）
 */
export async function renderKatexMath(
  container: HTMLElement,
  onLoadError?: (error: unknown) => void
): Promise<boolean> {
  const mathNodes = container.querySelectorAll<HTMLElement>('.katex-math, .katex-math-block');
  if (mathNodes.length === 0) {
    return true;
  }

  // 取得此渲染週期之專屬序號 Token
  const renderToken = ++currentRenderToken;

  try {
    const katex = await getKatexInstance();

    // 若非同步載入期間已有新渲染任務啟動，則安靜捨棄過期回呼
    if (renderToken !== currentRenderToken) {
      return true;
    }

    mathNodes.forEach((node) => {
      const rawMath = node.getAttribute('data-math');
      const formula = rawMath ? decodeURIComponent(rawMath) : node.textContent || '';
      const isDisplay = node.classList.contains('katex-math-block');

      try {
        node.innerHTML = renderFormulaWithCache(katex, formula, isDisplay);
        node.setAttribute('role', 'math');
        node.setAttribute('aria-label', formula);
      } catch (err) {
        // 渲染發生例外時降級顯示友善錯誤標籤
        node.innerHTML = `<span class="katex-error" title="${escapeHtml(String(err))}">${escapeHtml(formula)}</span>`;
      }
    });

    return true;
  } catch (error) {
    console.error('KaTeX 載入或繪製失敗:', error);
    onLoadError?.(error);
    return false;
  }
}
