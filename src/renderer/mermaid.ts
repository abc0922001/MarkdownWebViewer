import {
  parse,
  render,
  PeleError,
  type ParsedDiagramModel,
  type RenderOptions,
} from 'pele';
import type { Mermaid, InitializeConfig } from 'mermaid';
import { SYSTEM_MONO_FONT_STACK, SYSTEM_SANS_FONT_STACK } from '../themes/registry';

/** 官方 Mermaid Fallback 模組非同步載入函式型別 */
export type MermaidFallbackLoader = () => Promise<Mermaid>;

/** 已解析並快取於記憶體之 Pele 圖表重排資料（供閱讀模式／版面／視窗縮放免重新 parse） */
interface CachedPeleDiagram {
  /** 已解析完成之 Pele 圖表語法樹模型 */
  model: ParsedDiagramModel;
  /** 該圖表節點所使用之 SVG ID 前綴 */
  idPrefix: string;
  /** 上次渲染時量測之容器內寬（0 代表隱藏或尚未量測） */
  lastWidth: number;
}

/** 預設官方 Mermaid Fallback 動態載入器（僅於 Pele 解析失敗或不支援該類型時觸發） */
const defaultMermaidFallbackLoader: MermaidFallbackLoader = () =>
  import('mermaid').then((m) => m.default);

/** 快取之官方 Mermaid Fallback 渲染器實例（僅於 Pele 無法渲染時按需載入） */
let mermaidFallbackInstance: Mermaid | null = null;
/** 快取之官方 Mermaid 載入 Promise，防止並行重複載入 */
let mermaidFallbackPromise: Promise<Mermaid> | null = null;
/** 目前使用之官方 Mermaid Fallback 載入器 */
let mermaidFallbackLoader: MermaidFallbackLoader = defaultMermaidFallbackLoader;
/** 渲染序號 Token，用於競態條件（Race Condition）防禦，防止過期的非同步回呼覆蓋最新內容 */
let currentRenderToken = 0;

/** 以圖表 DOM 元素為鍵快取已解析之 Pele 模型，節點移除後自動由 GC 回收（零持久化） */
const peleDiagramCache = new WeakMap<HTMLElement, CachedPeleDiagram>();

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

/** 比對 YAML frontmatter 頂層區塊（不含註解或圖表內文） */
const FRONTMATTER_REGEX = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:[ \t]*\r?\n|$)/;
/** 比對 YAML 行內或區塊形式之 `markdownAlwaysOn: true`（略過註解行與引號鍵名） */
const YAML_MARKDOWN_ALWAYS_ON_REGEX =
  /^(?![ \t]*#)(?:.*[,{\s])?markdownAlwaysOn[ \t]*:[ \t]*true(?=[ \t]*(?:[,}#]|$))/im;
/** 比對圖表開頭連續之 `%%{init: ...}%%` 指令區塊 */
const LEADING_DIRECTIVE_REGEX = /^%%\{([\s\S]*?)\}%%[ \t]*(?:\r?\n|$)/;
/** 比對 JSON 指令內之 `"markdownAlwaysOn": true`（亦相容未加引號之 JS 物件寫法） */
const DIRECTIVE_MARKDOWN_ALWAYS_ON_REGEX =
  /(?:["']?markdownAlwaysOn["']?)[ \t]*:[ \t]*true\b/i;

/**
 * 檢查圖表標頭設定（YAML frontmatter 或開頭 `%%{init}%%` 指令）是否明確啟用
 * `markdownAlwaysOn: true`。
 *
 * `pele@1.13.0` 基準為 Mermaid 12.1.0，尚未支援此 Mermaid 13 設定；
 * 僅掃描標頭區塊以避免圖表訊息或節點文字內含相同字樣時誤觸 2.58 MB 官方 fallback。
 *
 * @param source 已 trim 之圖表原始碼
 * @returns 若標頭明確啟用 `markdownAlwaysOn: true` 則回傳 true
 */
function requiresOfficialMermaidFallback(source: string): boolean {
  const fmMatch = source.match(FRONTMATTER_REGEX);
  let rest = source;
  if (fmMatch) {
    if (YAML_MARKDOWN_ALWAYS_ON_REGEX.test(fmMatch[1])) {
      return true;
    }
    rest = source.slice(fmMatch[0].length);
  }

  // 檢查前導連續 %%{...}%% 指令（允許 frontmatter 後接指令或空白行）
  let cursor = rest.trimStart();
  while (true) {
    const dirMatch = cursor.match(LEADING_DIRECTIVE_REGEX);
    if (!dirMatch) break;
    if (DIRECTIVE_MARKDOWN_ALWAYS_ON_REGEX.test(dirMatch[1])) {
      return true;
    }
    cursor = cursor.slice(dirMatch[0].length).trimStart();
  }
  return false;
}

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
 * 查詢 Pele 主力圖表渲染器是否已載入完成。
 *
 * 由於 `pele` 為本懶載入模組之靜態相依（獨立打包為 `pele-*.js`），
 * 只要本模組完成動態匯入，Pele 即可同步執行渲染，故恒回傳 true。
 *
 * @returns 已就緒回傳 true
 */
export function isPeleLoaded(): boolean {
  return true;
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
 * 主要供單元測試驗證「Pele 成功時零載入官方套件」與「離線載入失敗後恢復重試」情境。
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
 * 於圖表容器內渲染 Error Boundary 微型提示框，保留 Pele `PeleError` 之錯誤碼、訊息與行列定位資訊。
 *
 * @param element 欲顯示錯誤提示之圖表容器元素
 * @param err Pele 拋出之原始錯誤物件
 */
function renderErrorBoundary(element: HTMLElement, err: unknown): void {
  const rawMsg = err instanceof Error ? err.message : '語法錯誤';
  const firstLine = escapeErrorHtml(rawMsg.split('\n')[0]);
  const codeInfo = err instanceof PeleError ? `[${escapeErrorHtml(err.code)}] ` : '';
  const locationInfo =
    err instanceof PeleError && err.line > 0
      ? ` [行 ${err.line}${err.column > 0 ? `, 欄 ${err.column}` : ''}]`
      : '';

  element.innerHTML = `
    <div class="mermaid-error">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <span>Mermaid 圖表解析失敗 (${codeInfo}${firstLine}${locationInfo})</span>
    </div>
  `;
}

/**
 * 建構 Pele 渲染參數，統一鎖定系統無襯線／等寬字體測量並啟用響應式自動轉向。
 *
 * 注意：`autoDirection: true` 與 `directionBreakpoint: 640` 會依容器實際寬度於全模式生效，
 * 包含桌面雙欄分割模式下預覽窗格窄於 640px 之情境；僅當橫向圖表自然寬度超出容器
 * 且直向排版確實較窄時才會自動轉為直向。
 *
 * @param idPrefix 圖表 SVG 內部唯一識別前綴
 * @param maxWidth 容器可用內寬（像素），省略或 <= 0 時不限制
 * @returns Pele 渲染設定物件
 */
function getPeleRenderOptions(idPrefix: string, maxWidth?: number): RenderOptions {
  return {
    idPrefix,
    fontFamily: SYSTEM_SANS_FONT_STACK,
    fontFamilyMono: SYSTEM_MONO_FONT_STACK,
    responsive: true,
    autoDirection: true,
    directionBreakpoint: 640,
    ...(maxWidth !== undefined && maxWidth > 0 ? { maxWidth } : {}),
  };
}

/**
 * 量測圖表容器目前之可用內容寬度（扣除左右 padding）。
 *
 * 於 JSDOM 或純編輯模式等隱藏狀態下（`clientWidth <= 0`）回傳 undefined，避免誤套極小寬度。
 *
 * @param element `.mermaid-diagram` DOM 容器元素
 * @returns 正整數內容寬度（px），無法量測時回傳 undefined
 */
function getDiagramContentWidth(element: HTMLElement): number | undefined {
  const clientWidth = element.clientWidth;
  if (!(clientWidth > 0)) {
    return undefined;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const styles = window.getComputedStyle(element);
    const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
    const inner = Math.floor(clientWidth - padX);
    return inner > 0 ? inner : undefined;
  }
  return Math.floor(clientWidth);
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
 * 設定 Mermaid / Pele 向量圖表之渲染主題狀態。
 *
 * Pele 透過 `--pele-*` CSS 自訂屬性即時響應主題切換，絕不重渲染 SVG；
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
 * 原地同步既有 Pele 圖表節點與 `<svg>` 之 `data-theme` 屬性，不觸發任何重新渲染。
 *
 * @param container 包含已渲染圖表之預覽容器 DOM 元素
 * @param theme 欲同步之目標極性（'dark' | 'light'）
 */
export function syncPeleThemeAttributes(
  container: HTMLElement,
  theme: 'dark' | 'light'
): void {
  setMermaidTheme(theme);
  container
    .querySelectorAll<HTMLElement>('.mermaid-diagram[data-renderer="pele"]')
    .forEach((element) => {
      element.dataset.theme = theme;
      const svgEl = element.querySelector('svg');
      if (svgEl) {
        svgEl.setAttribute('data-theme', theme);
      }
    });
}

/**
 * 依據各圖表容器目前寬度重排既有 Pele 圖表（使用 `WeakMap` 快取模型免重新 parse）。
 *
 * 僅在容器可見（寬度 > 0）且與上次渲染寬度差異 `>= 2px` 時執行 `render()`，
 * 確保切換閱讀模式、自純編輯模式切回預覽或視窗縮放時寬圖表可自動轉向或重新排版。
 *
 * @param container 包含已渲染圖表之預覽容器 DOM 元素
 * @returns 本次實際觸發重排之圖表數量
 */
export function relayoutPeleDiagrams(container: HTMLElement): number {
  const elements = container.querySelectorAll<HTMLElement>(
    '.mermaid-diagram[data-renderer="pele"]'
  );
  let relaidOutCount = 0;

  elements.forEach((element) => {
    const cached = peleDiagramCache.get(element);
    if (!cached) return;

    const width = getDiagramContentWidth(element);
    if (width === undefined) return;
    if (Math.abs(width - cached.lastWidth) < 2) return;

    try {
      const rendered = render(cached.model, getPeleRenderOptions(cached.idPrefix, width));
      const appliedTheme: 'dark' | 'light' =
        element.dataset.theme === 'dark' || element.dataset.theme === 'light'
          ? element.dataset.theme
          : currentTheme;

      element.innerHTML = rendered.svg;
      element.dataset.theme = appliedTheme;
      const svgEl = element.querySelector('svg');
      if (svgEl) {
        svgEl.setAttribute('data-theme', appliedTheme);
      }
      cached.lastWidth = width;
      relaidOutCount++;
    } catch (err) {
      console.warn('[Pele] 圖表寬度重排失敗，保留既有 SVG:', err);
    }
  });

  return relaidOutCount;
}

/**
 * 僅針對已由官方 Mermaid Fallback 繪製之圖表節點套用新主題並重繪，
 * 避免 `Alt+T` 切換主題時無謂重繪 Pele 圖表或其他預覽內容。
 *
 * @param container 包含圖表之預覽容器 DOM 元素
 * @param theme 可選指定之目標極性，未指定時自動依據 DOM 目前狀態校準
 * @param onFallbackLoadError 官方 Mermaid Fallback 模組載入失敗時之可選回呼（供呼叫端分類提示）
 * @returns 全部 Fallback 圖表重繪成功回傳 true，否則回傳 false
 */
export async function rerenderMermaidFallbacks(
  container: HTMLElement,
  theme?: 'dark' | 'light',
  onFallbackLoadError?: (error: unknown) => void
): Promise<boolean> {
  const elements = container.querySelectorAll<HTMLElement>(
    '.mermaid-diagram[data-renderer="mermaid-fallback"]'
  );
  if (elements.length === 0) {
    return true;
  }

  const targetTheme = theme ?? getActiveTheme();
  setMermaidTheme(targetTheme);

  const token = ++currentRenderToken;
  let hasError = false;

  try {
    const mermaidFallback = await getMermaidFallback();
    if (token !== currentRenderToken) return true;

    for (let i = 0; i < elements.length; i++) {
      if (token !== currentRenderToken) return true;

      const element = elements[i];
      const rawCode = element.dataset.raw
        ? decodeURIComponent(element.dataset.raw)
        : element.textContent || '';
      const trimmedCode = rawCode.trim();
      if (!trimmedCode) continue;

      const fallbackId = `mermaid-fallback-theme-${token}-${i}`;
      try {
        const { svg, bindFunctions } = await mermaidFallback.render(fallbackId, trimmedCode, {
          config: getMermaidFallbackConfig(targetTheme),
        });
        if (token !== currentRenderToken) return true;

        element.innerHTML = svg;
        bindFunctions?.(element);
        element.dataset.theme = targetTheme;
        element.dataset.renderer = 'mermaid-fallback';
        const svgEl = element.querySelector('svg');
        if (svgEl) {
          svgEl.setAttribute('data-theme', targetTheme);
        }
      } catch (err) {
        if (token !== currentRenderToken) return true;
        cleanupFallbackTempNodes(element, fallbackId);
        hasError = true;
        renderErrorBoundary(element, err);
      }
    }
  } catch (err) {
    console.error('[Mermaid Fallback] 主題重繪載入失敗:', err);
    onFallbackLoadError?.(err);
    return false;
  }

  return !hasError;
}

/**
 * 掃描並使用雙層引擎渲染指定容器內之所有 Mermaid 圖表節點。
 *
 * 主力採用純 JS 零 runtime 相依之 Pele 同步渲染（成功時絕不載入官方套件）；
 * 僅於 Pele 解析失敗或不支援該圖表類型（如 `zenuml`、`json`、`yaml`）時，
 * 才懶載入官方 `mermaid` 13 套件以相同原始碼重試一次。
 * 若雙邊皆失敗或離線載入失敗，則清除暫態節點並保留原始 Pele `PeleError` 錯誤碼、訊息與行／欄提示。
 *
 * @param container 包含 `.mermaid-diagram` 節點之容器 DOM 元素
 * @param theme 可選指定欲套用之視覺主題，未指定時自動依據 DOM 目前狀態校準
 * @param onFallbackLoadError 官方 Mermaid Fallback 模組載入失敗時之可選回呼（不含圖表語法解析錯誤）
 * @returns 全部圖表渲染成功回傳 true，若存在語法錯誤或例外則回傳 false
 */
export async function renderMermaidDiagrams(
  container: HTMLElement,
  theme?: 'dark' | 'light',
  onFallbackLoadError?: (error: unknown) => void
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

  // 累加渲染 Token，使後續輸入可立即使前次未完成之非同步 Fallback 流程作廢
  const token = ++currentRenderToken;
  let hasError = false;

  for (let i = 0; i < elements.length; i++) {
    if (token !== currentRenderToken) return true;

    const element = elements[i];
    // 自 data-raw 屬性還原原始 Mermaid 語法字串
    const rawCode = element.dataset.raw
      ? decodeURIComponent(element.dataset.raw)
      : element.textContent || '';
    const trimmedCode = rawCode.trim();

    if (!trimmedCode) continue;

    const idPrefix = `pele-${token}-${i}`;
    const maxWidth = getDiagramContentWidth(element);

    try {
      if (requiresOfficialMermaidFallback(trimmedCode)) {
        throw new PeleError(
          'Pele 尚未支援 markdownAlwaysOn 設定',
          'unsupported-diagram'
        );
      }
      const model = parse(trimmedCode);
      const rendered = render(model, getPeleRenderOptions(idPrefix, maxWidth));
      if (token !== currentRenderToken) return true;

      // Pele 已文件化文字跳脫、連結 scheme 過濾與大小限制；直接寫入保留行內 --_* CSS 變數
      element.innerHTML = rendered.svg;
      element.dataset.theme = targetTheme;
      element.dataset.renderer = 'pele';
      element.classList.add('rendered');

      const svgEl = element.querySelector('svg');
      if (svgEl) {
        svgEl.setAttribute('data-theme', targetTheme);
      }

      peleDiagramCache.set(element, {
        model,
        idPrefix,
        lastWidth: maxWidth ?? 0,
      });
    } catch (peleErr: unknown) {
      if (token !== currentRenderToken) return true;
      peleDiagramCache.delete(element);

      const fallbackId = `mermaid-fallback-${token}-${i}`;
      try {
        let mermaidFallback: Mermaid;
        try {
          mermaidFallback = await getMermaidFallback();
        } catch (fallbackLoadErr) {
          if (token === currentRenderToken) {
            onFallbackLoadError?.(fallbackLoadErr);
          }
          throw fallbackLoadErr;
        }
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
        renderErrorBoundary(element, peleErr);
      }
    }
  }

  return !hasError;
}
