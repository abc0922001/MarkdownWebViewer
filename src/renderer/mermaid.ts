import { mount } from 'ondine';
import { create, RenderError, type Render } from 'ondine/compiler/wasm';
import allWasmUrl from 'ondine/compiler/wasm/all.wasm?url';
import type { Mermaid, InitializeConfig } from 'mermaid';
import { SYSTEM_SANS_FONT_STACK } from '../themes/registry';

/** 官方 Mermaid Fallback 模組非同步載入函式型別 */
export type MermaidFallbackLoader = () => Promise<Mermaid>;

/** 預設官方 Mermaid Fallback 動態載入器（僅於 Ondine 解析失敗時觸發） */
const defaultMermaidFallbackLoader: MermaidFallbackLoader = () =>
  import('mermaid').then((m) => m.default);

/** 快取之 Ondine WASM 圖表編譯渲染器實例 */
let ondineRenderer: Render.create.ReturnType | null = null;
/** 快取之 WASM 載入與編譯 Promise，防止並行重複請求 */
let ondineLoadingPromise: Promise<Render.create.ReturnType> | null = null;
/** 快取之官方 Mermaid Fallback 渲染器實例（僅於 Ondine 解析失敗時按需載入） */
let mermaidFallbackInstance: Mermaid | null = null;
/** 快取之官方 Mermaid 載入 Promise，防止並行重複載入 */
let mermaidFallbackPromise: Promise<Mermaid> | null = null;
/** 目前使用之官方 Mermaid Fallback 載入器 */
let mermaidFallbackLoader: MermaidFallbackLoader = defaultMermaidFallbackLoader;
/** 渲染序號 Token，用於競態條件（Race Condition）防禦，防止過期的非同步回呼覆蓋最新內容 */
let currentRenderToken = 0;

/** 官方 Mermaid Fallback 固定字型堆疊（全主題一致採用系統無襯線字體，避免節點文字溢出） */
const FALLBACK_FONT_FAMILY = SYSTEM_SANS_FONT_STACK;

/** 官方 Mermaid Fallback 深淺雙主題查表設定（嚴格對齊 DESIGN.md 與 tokens.css） */
const MERMAID_FALLBACK_THEME_CONFIGS: Record<'light' | 'dark', InitializeConfig> = {
  light: {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: 'strict',
    theme: 'default',
    fontFamily: FALLBACK_FONT_FAMILY,
    themeVariables: {
      darkMode: false,
      background: '#F5F6F7',
      primaryColor: '#EEF0FF',
      primaryTextColor: '#08090A',
      primaryBorderColor: '#5E6AD2',
      lineColor: '#4B5563',
      secondaryColor: '#EBECEE',
      tertiaryColor: '#FFFFFF',
      textColor: '#08090A',
      mainBkg: '#FFFFFF',
      nodeBorder: '#5E6AD2',
      nodeTextColor: '#08090A',
      titleColor: '#08090A',
      clusterBkg: '#EBECEE',
      clusterBorder: '#D1D5DB',
      edgeLabelBackground: '#F5F6F7',
      actorBkg: '#FFFFFF',
      actorBorder: '#5E6AD2',
      noteBkgColor: '#EEF0FF',
      noteTextColor: '#08090A',
      noteBorderColor: '#5E6AD2',
    },
  },
  dark: {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: 'strict',
    theme: 'dark',
    fontFamily: FALLBACK_FONT_FAMILY,
    themeVariables: {
      darkMode: true,
      background: '#0F1011',
      primaryColor: '#1E213A',
      primaryTextColor: '#F7F8F8',
      primaryBorderColor: '#5E6AD2',
      lineColor: '#8A8F98',
      secondaryColor: '#18191A',
      tertiaryColor: '#141516',
      textColor: '#F7F8F8',
      mainBkg: '#141516',
      nodeBorder: '#5E6AD2',
      nodeTextColor: '#F7F8F8',
      titleColor: '#F7F8F8',
      clusterBkg: '#141516',
      clusterBorder: '#34343A',
      edgeLabelBackground: '#0F1011',
      actorBkg: '#141516',
      actorBorder: '#5E6AD2',
      noteBkgColor: '#1E213A',
      noteTextColor: '#F7F8F8',
      noteBorderColor: '#5E6AD2',
    },
  },
};

/**
 * 依據指定視覺主題取得官方 Mermaid Fallback 渲染設定物件。
 *
 * @param theme 欲套用之視覺主題（'dark' | 'light'）
 * @returns 對齊 DESIGN.md 色彩階梯之 Mermaid 初始化設定
 */
function getMermaidFallbackConfig(theme: 'dark' | 'light'): InitializeConfig {
  return MERMAID_FALLBACK_THEME_CONFIGS[theme];
}

/**
 * 查詢 Ondine WASM 圖表編譯器是否已完成載入與初始化。
 *
 * @returns 已載入回傳 true，否則回傳 false
 */
export function isOndineLoaded(): boolean {
  return ondineRenderer !== null;
}

/**
 * 查詢官方 Mermaid Fallback 渲染器是否已完成載入與初始化。
 *
 * @returns 已載入回傳 true，否則回傳 false
 */
export function isMermaidFallbackLoaded(): boolean {
  return mermaidFallbackInstance !== null;
}

/**
 * 覆寫或還原官方 Mermaid Fallback 動態載入器，並重置快取狀態。
 *
 * 主要供單元測試驗證「Ondine 成功時零載入官方套件」與「離線載入失敗後恢復重試」情境。
 * 傳入 null 或省略參數時將還原為預設之 `import('mermaid')` 載入器。
 *
 * @param loader 自訂載入函式，或 null 以還原預設載入器
 */
export function setMermaidFallbackLoader(loader?: MermaidFallbackLoader | null): void {
  mermaidFallbackLoader = loader ?? defaultMermaidFallbackLoader;
  mermaidFallbackInstance = null;
  mermaidFallbackPromise = null;
}

/**
 * 依需求延遲載入並初始化官方 Mermaid Fallback 渲染器。
 *
 * 若載入過程拋出例外（例如純離線環境且尚未快取對應 Chunk），
 * 會重置 `mermaidFallbackPromise` 為 null，確保恢復連線後能再次重試。
 *
 * @returns 初始化完畢之官方 Mermaid 實例
 */
async function getMermaidFallback(): Promise<Mermaid> {
  if (mermaidFallbackInstance) {
    return mermaidFallbackInstance;
  }
  if (!mermaidFallbackPromise) {
    mermaidFallbackPromise = (async () => {
      try {
        const instance = await mermaidFallbackLoader();
        instance.initialize(getMermaidFallbackConfig(currentTheme));
        mermaidFallbackInstance = instance;
        return instance;
      } catch (err) {
        mermaidFallbackPromise = null;
        throw err;
      }
    })();
  }
  return mermaidFallbackPromise;
}

/**
 * 防禦性清除官方 Mermaid 渲染期間可能殘留於文件層級之暫態節點。
 *
 * @param element 目前渲染中之圖表容器元素
 * @param fallbackId 傳入官方 Mermaid `render` 之唯一識別碼
 */
function cleanupFallbackTempNodes(element: HTMLElement, fallbackId: string): void {
  if (typeof document === 'undefined') return;
  for (const id of [`d${fallbackId}`, fallbackId]) {
    const node = document.getElementById(id);
    if (node && !element.contains(node)) {
      node.remove();
    }
  }
}

/**
 * 對錯誤訊息字串進行 HTML 特殊字元跳脫，避免語法錯誤訊息內含標籤字元破壞 DOM。
 *
 * @param str 原始錯誤訊息字串
 * @returns 跳脫後之安全字串
 */
function escapeErrorHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 於圖表容器內渲染 Error Boundary 微型提示框，保留 Ondine `RenderError` 之行列定位資訊。
 *
 * @param element 欲顯示錯誤提示之圖表容器元素
 * @param err Ondine 拋出之原始錯誤物件
 */
function renderErrorBoundary(element: HTMLElement, err: unknown): void {
  const rawMsg = err instanceof Error ? err.message : '語法未完成或錯誤';
  const firstLine = escapeErrorHtml(rawMsg.split('\n')[0]);
  const locationInfo =
    err instanceof RenderError && err.line > 0
      ? ` [行 ${err.line}${err.column > 0 ? `, 欄 ${err.column}` : ''}]`
      : '';

  element.innerHTML = `
    <div class="mermaid-error">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <span>Mermaid 圖表解析中 (${firstLine}${locationInfo})</span>
    </div>
  `;
}

/**
 * 取得目前環境或 DOM 根節點所套用之色彩主題。
 * 優先依據 DOM 根節點（html）之 class 進行偵測，若包含 'dark' 則為深色主題，否則為淺色主題。
 *
 * @returns 目前作用中之主題（'dark' | 'light'）
 */
export function getActiveTheme(): 'dark' | 'light' {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  }
  return 'light';
}

/** 目前作用中之圖表色彩主題，依據 DOM 根節點狀態自動初始化 */
let currentTheme: 'dark' | 'light' = getActiveTheme();

/**
 * 手動以預先編譯之 WebAssembly.Module 或 Base64 字串初始化 Ondine 渲染器。
 *
 * 供單元測試環境（JSDOM / Vitest）或自訂預載流程直接注入模組使用。
 *
 * @param wasmModule WebAssembly 模組實例或 Base64 編碼之 WASM 字串
 * @returns 初始化完畢之 Ondine 渲染器實例
 */
export function initOndineRenderer(
  wasmModule: WebAssembly.Module | string
): Render.create.ReturnType {
  ondineRenderer = create({ modules: { all: wasmModule } });
  ondineLoadingPromise = Promise.resolve(ondineRenderer);
  return ondineRenderer;
}

/**
 * 延遲非同步載入並串流編譯 Ondine (`all.wasm`) WebAssembly 圖表引擎。
 *
 * 僅於首次偵測到 `.mermaid-diagram` 渲染需求時才發起網路請求與 WASM 編譯，
 * 確保未包含圖表之文件維持 0 KB 額外執行期負擔。
 *
 * @returns 初始化完畢之 Ondine 渲染器實例
 */
async function getOndineRenderer(): Promise<Render.create.ReturnType> {
  if (ondineRenderer) {
    return ondineRenderer;
  }
  if (!ondineLoadingPromise) {
    ondineLoadingPromise = (async () => {
      try {
        let wasmModule: WebAssembly.Module;
        if (typeof WebAssembly.compileStreaming === 'function') {
          try {
            wasmModule = await WebAssembly.compileStreaming(fetch(allWasmUrl));
          } catch {
            // 若開發伺服器未回傳 application/wasm MIME 標頭，自動降級為 ArrayBuffer 編譯
            const response = await fetch(allWasmUrl);
            const buffer = await response.arrayBuffer();
            wasmModule = await WebAssembly.compile(buffer);
          }
        } else {
          const response = await fetch(allWasmUrl);
          const buffer = await response.arrayBuffer();
          wasmModule = await WebAssembly.compile(buffer);
        }
        ondineRenderer = create({ modules: { all: wasmModule } });
        return ondineRenderer;
      } catch (err) {
        ondineLoadingPromise = null;
        throw err;
      }
    })();
  }
  return ondineLoadingPromise;
}

/**
 * 設定 Mermaid / Ondine 向量圖表之渲染主題狀態。
 *
 * Ondine 透過 `--ondine-*` CSS 自訂屬性即時響應主題切換，無須重新初始化編譯器；
 * 若官方 Mermaid Fallback 渲染器已載入，則同步重新套用對應主題之初始化設定。
 *
 * @param theme 欲套用之視覺主題（'dark' | 'light'）
 */
export function setMermaidTheme(theme: 'dark' | 'light'): void {
  currentTheme = theme;
  if (mermaidFallbackInstance) {
    mermaidFallbackInstance.initialize(getMermaidFallbackConfig(theme));
  }
}

/**
 * 掃描並使用雙層引擎渲染指定容器內之所有 Mermaid 圖表節點。
 *
 * 主力採用 Ondine Rust/WASM 編譯器搭配 210B `mount` 極速掛載（成功時絕不載入官方套件）；
 * 僅於 Ondine 解析失敗時，才懶載入官方 `mermaid` 套件以相同原始碼重試一次。
 * 若雙邊皆失敗或離線載入失敗，則清除暫態節點並保留原始 Ondine `RenderError` 行／欄提示。
 *
 * @param container 包含 `.mermaid-diagram` 節點之容器 DOM 元素
 * @param theme 可選指定欲套用之視覺主題，未指定時自動依據 DOM 目前狀態校準
 * @returns 全部圖表渲染成功回傳 true，若存在語法錯誤或例外則回傳 false
 */
export async function renderMermaidDiagrams(
  container: HTMLElement,
  theme?: 'dark' | 'light'
): Promise<boolean> {
  const elements = container.querySelectorAll<HTMLElement>('.mermaid-diagram');
  if (elements.length === 0) {
    return true;
  }

  // 自動依據指定主題或 DOM 目前狀態校準主題標記
  const targetTheme = theme ?? getActiveTheme();
  if (targetTheme !== currentTheme) {
    setMermaidTheme(targetTheme);
  }

  // 累加渲染 Token，使後續輸入可立即使前次未完成之非同步載入流程作廢
  const token = ++currentRenderToken;
  let hasError = false;

  try {
    const renderer = await getOndineRenderer();
    if (token !== currentRenderToken) return true; // 捨棄過期之渲染請求

    for (let i = 0; i < elements.length; i++) {
      if (token !== currentRenderToken) return true;

      const element = elements[i];
      // 自 data-raw 屬性還原原始 Mermaid 語法字串
      const rawCode = element.dataset.raw
        ? decodeURIComponent(element.dataset.raw)
        : element.textContent || '';
      const trimmedCode = rawCode.trim();

      if (!trimmedCode) continue;

      const idPrefix = `ondine-${token}-${i}`;

      try {
        const rendered = renderer.render(trimmedCode, {
          idPrefix,
          responsive: true,
        });
        if (token !== currentRenderToken) return true;

        mount(element, rendered);
        element.dataset.theme = targetTheme;
        element.dataset.renderer = 'ondine';
        element.classList.add('rendered');

        const svgEl = element.querySelector('svg');
        if (svgEl) {
          svgEl.setAttribute('data-theme', targetTheme);
        }
      } catch (ondineErr: unknown) {
        if (token !== currentRenderToken) return true;

        const fallbackId = `mermaid-fallback-${token}-${i}`;
        try {
          const mermaidFallback = await getMermaidFallback();
          if (token !== currentRenderToken) return true;

          const { svg, bindFunctions } = await mermaidFallback.render(fallbackId, trimmedCode, {
            config: getMermaidFallbackConfig(targetTheme),
          });
          if (token !== currentRenderToken) return true;

          element.innerHTML = svg;
          bindFunctions?.(element);
          element.dataset.theme = targetTheme;
          element.dataset.renderer = 'mermaid-fallback';
          element.classList.add('rendered');

          const svgEl = element.querySelector('svg');
          if (svgEl) {
            svgEl.setAttribute('data-theme', targetTheme);
          }
        } catch {
          if (token !== currentRenderToken) return true;
          cleanupFallbackTempNodes(element, fallbackId);
          hasError = true;
          renderErrorBoundary(element, ondineErr);
        }
      }
    }
  } catch (err) {
    console.error('Failed to load or render Ondine Mermaid compiler:', err);
    return false;
  }

  return !hasError;
}
