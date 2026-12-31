/**
 * 文件主題執行期管理器與鍵盤無障礙下拉選單控制器
 *
 * 核心保證：
 * 1. 嚴格無痕暫態（Zero-Persistence）：主題狀態僅存於記憶體，絕不寫入 localStorage / sessionStorage / IndexedDB / Cookie。
 * 2. 按需下載：僅在使用者首次切換至該主題時才動態載入對應 CSS Chunk 與 Google Fonts `<link crossorigin="anonymous">`。
 * 3. 非阻塞降級與失敗重試：CSS Chunk 套用完成即結束 `aria-busy`；字型在背景非阻塞載入，失敗或逾時立即移除失敗 `<link>`
 *    並清除 Promise 快取，不阻斷切換且恢復連線後再次切換可重試成功。
 * 4. 競態條件防禦：透過遞增 `currentSwitchToken`，確保快速連續切換時以最後一次選擇為準。
 * 5. 一致性匯出快照：透過不可變 `ActiveThemeSnapshot` 與 `awaitActiveThemeSnapshot()` 確保匯出 HTML / PNG 時
 *    id、CSS、極性與 fontUrl 絕不撕裂。
 */

import {
  DOC_THEMES,
  getDocThemeDefinition,
  resolveDocThemePolarity,
  type DocThemeDefinition,
  type DocThemeId,
  type DocThemePolarity,
} from './registry';
import type { LayoutSwitcher } from '../layout/switcher';
import { showToast } from '../utils/toast';
import { classifyRuntimeLazyLoadError, getDocThemeErrorToast } from '../utils/lazy-notice';

/** 作用中文件主題之不可變原子快照（供 HTML / PNG 匯出器讀取，杜絕切換中途狀態撕裂） */
export interface ActiveThemeSnapshot {
  /** 主題識別碼 */
  readonly id: DocThemeId;
  /** 主題完整名稱 */
  readonly name: string;
  /** 主題固有極性 */
  readonly polarity: DocThemePolarity;
  /** 該主題專屬 CSS 字串（預設主題為空字串） */
  readonly css: string;
  /** 共用 Google Fonts css2 URL（無須下載字型時為 null） */
  readonly fontUrl: string | null;
}

/** 掛載當前作用中主題 CSS 之 `<style>` 元素 ID */
const ACTIVE_THEME_STYLE_ID = 'active-doc-theme';
/** 字型樣式表載入逾時毫秒數（避免離線／慢網路永久懸掛） */
const FONT_LOAD_TIMEOUT_MS = 10000;

/** 不可變預設主題快照 */
const DEFAULT_SNAPSHOT: ActiveThemeSnapshot = Object.freeze({
  id: 'default',
  name: DOC_THEMES[0].name,
  polarity: 'auto',
  css: '',
  fontUrl: null,
});

/** 目前已完整套用之原子快照 */
let activeSnapshot: ActiveThemeSnapshot = DEFAULT_SNAPSHOT;
/** 已成功載入之主題 CSS 記憶體快取（Map） */
const loadedThemeCssCache = new Map<DocThemeId, string>();
/** 進行中之主題 CSS Chunk 載入 Promise（失敗後移除以允許重試） */
const pendingThemeCssPromises = new Map<DocThemeId, Promise<string>>();
/** 已成功載入之 Google Fonts URL 集合 */
const loadedFontUrls = new Set<string>();
/** 進行中之 Google Fonts `<link>` 載入 Promise（失敗／逾時後移除以允許重試） */
const pendingFontPromises = new Map<string, Promise<boolean>>();
/** 遞增切換序號 Token，防止慢到的舊非同步切換覆蓋新主題 */
let currentSwitchToken = 0;
/** 最新一次進行中之主題 CSS 切換 Promise（供匯出前等待一致快照） */
let pendingSwitchPromise: Promise<ActiveThemeSnapshot> | null = null;
/** UI 元件同步回呼函式 */
let uiSyncListeners: Array<(snapshot: ActiveThemeSnapshot) => void> = [];
/** 載入狀態回呼函式（僅反映主題 CSS Chunk 載入期間） */
let busyListeners: Array<(busy: boolean) => void> = [];

/**
 * 取得或建立 `<style id="active-doc-theme">` 元素。
 *
 * @returns 作用中主題 `<style>` DOM 元素
 */
function ensureActiveThemeStyleElement(): HTMLStyleElement {
  let el = document.getElementById(ACTIVE_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = ACTIVE_THEME_STYLE_ID;
    document.head.appendChild(el);
  }
  return el;
}

/**
 * 將作用中主題 ID 同步至預覽容器與內容元素之 `data-doc-theme` 屬性。
 *
 * @param themeId 目標文件主題識別碼
 */
function applyDomThemeAttribute(themeId: DocThemeId): void {
  if (typeof document === 'undefined') return;
  const scrollContainer = document.getElementById('preview-scroll-container');
  const previewContent = document.getElementById('preview-content');
  if (scrollContainer) {
    scrollContainer.setAttribute('data-doc-theme', themeId);
  }
  if (previewContent) {
    previewContent.setAttribute('data-doc-theme', themeId);
  }
}

/**
 * 廣播 `aria-busy` 載入狀態變更。
 *
 * @param busy 是否正在載入主題 CSS Chunk
 */
function notifyBusy(busy: boolean): void {
  busyListeners.forEach((cb) => cb(busy));
}

/**
 * 廣播主題原子快照已更新。
 *
 * @param snapshot 最新作用中主題快照
 */
function notifySnapshot(snapshot: ActiveThemeSnapshot): void {
  uiSyncListeners.forEach((cb) => cb(snapshot));
}

/**
 * 按需載入並快取指定主題之 CSS Chunk 字串。
 *
 * 若載入失敗，立即清除 `pendingThemeCssPromises` 快取以利後續連線恢復後重試。
 *
 * @param def 目標主題定義
 * @returns 主題 CSS 字串
 */
async function loadThemeCss(def: DocThemeDefinition): Promise<string> {
  if (!def.loadCss) {
    return '';
  }
  const cached = loadedThemeCssCache.get(def.id);
  if (cached !== undefined) {
    return cached;
  }

  let promise = pendingThemeCssPromises.get(def.id);
  if (!promise) {
    promise = def
      .loadCss()
      .then((css) => {
        loadedThemeCssCache.set(def.id, css);
        pendingThemeCssPromises.delete(def.id);
        return css;
      })
      .catch((err) => {
        pendingThemeCssPromises.delete(def.id);
        throw err;
      });
    pendingThemeCssPromises.set(def.id, promise);
  }
  return promise;
}

/**
 * 非阻塞載入指定之 Google Fonts `css2` 樣式表，具備失敗清理與逾時重試保護。
 *
 * 加上 `crossOrigin="anonymous"` 使回應可回傳真實 HTTP 200（配合 Workbox `statuses: [200]`），
 * 若載入失敗或逾時，立即移除失敗 `<link>` 且不寫入 `loadedFontUrls`，確保恢復連線後再切可重試成功。
 *
 * @param fontUrl Google Fonts `css2` 樣式表網址
 * @param timeoutMs 逾時毫秒數，預設 10000ms
 * @returns 成功載入回傳 true，失敗或逾時回傳 false
 */
export function loadThemeFonts(
  fontUrl: string,
  timeoutMs: number = FONT_LOAD_TIMEOUT_MS
): Promise<boolean> {
  if (typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (loadedFontUrls.has(fontUrl)) {
    return Promise.resolve(true);
  }

  const existingPromise = pendingFontPromises.get(fontUrl);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = new Promise<boolean>((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = fontUrl;
    link.crossOrigin = 'anonymous';
    link.setAttribute('data-doc-font-url', fontUrl);

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pendingFontPromises.delete(fontUrl);
      if (ok) {
        loadedFontUrls.add(fontUrl);
      } else {
        // 失敗或逾時立即移除，絕不永久留存失效節點或阻止下次重試
        link.remove();
      }
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    link.addEventListener('load', () => finish(true), { once: true });
    link.addEventListener('error', () => finish(false), { once: true });

    document.head.appendChild(link);
  });

  pendingFontPromises.set(fontUrl, promise);
  return promise;
}

/**
 * 切換文件主題（含按需載入 CSS Chunk、競態防禦與非阻塞背景字型載入）。
 *
 * 注意：`aria-busy` 僅於主題 CSS Chunk 載入並套用期間為 true，一旦樣式套用完成即立刻結束，
 * 不會等待外部 Google Fonts 下載完成，確保離線環境下切換操作零卡頓。
 *
 * @param themeId 欲切換之目標文件主題識別碼
 * @param options 可選設定（例如是否停用字型降級提示 Toast 或自訂字型載入逾時）
 * @returns 套用結果（若途中被更新的切換取代，回傳目前最新快照且 `superseded: true`）
 */
export async function applyDocumentTheme(
  themeId: DocThemeId,
  options: { silent?: boolean; fontTimeoutMs?: number } = {}
): Promise<{ snapshot: ActiveThemeSnapshot; superseded: boolean; cssLoaded: boolean }> {
  const def = getDocThemeDefinition(themeId);
  const token = ++currentSwitchToken;

  if (def.id === 'default') {
    const styleEl = typeof document !== 'undefined'
      ? (document.getElementById(ACTIVE_THEME_STYLE_ID) as HTMLStyleElement | null)
      : null;
    if (styleEl) {
      styleEl.textContent = '';
    }
    applyDomThemeAttribute('default');
    activeSnapshot = DEFAULT_SNAPSHOT;
    pendingSwitchPromise = null;
    notifyBusy(false);
    notifySnapshot(activeSnapshot);
    return { snapshot: activeSnapshot, superseded: false, cssLoaded: true };
  }

  // 僅在尚未快取 CSS 時進入載入 busy 狀態
  const needsAsyncLoad = !loadedThemeCssCache.has(def.id);
  if (needsAsyncLoad) {
    notifyBusy(true);
  }

  const switchTask = (async (): Promise<{
    snapshot: ActiveThemeSnapshot;
    superseded: boolean;
    cssLoaded: boolean;
  }> => {
    try {
      const css = await loadThemeCss(def);

      // 若等待期間已觸發新的切換，立即丟棄此過期結果
      if (token !== currentSwitchToken) {
        return { snapshot: activeSnapshot, superseded: true, cssLoaded: false };
      }

      if (typeof document !== 'undefined') {
        const styleEl = ensureActiveThemeStyleElement();
        styleEl.textContent = css;
      }
      applyDomThemeAttribute(def.id);

      // 原子替換不可變快照，保證匯出器讀到之一致性
      activeSnapshot = Object.freeze({
        id: def.id,
        name: def.name,
        polarity: def.polarity,
        css,
        fontUrl: def.fontUrl,
      });

      // CSS 套用完成即立刻解除 aria-busy 與通知 UI，不等外部字型下載
      notifyBusy(false);
      notifySnapshot(activeSnapshot);

      // 在背景非阻塞觸發字型下載；若失敗則僅提示降級系統字體，不影響主題套用
      if (def.fontUrl && !loadedFontUrls.has(def.fontUrl)) {
        void loadThemeFonts(def.fontUrl, options.fontTimeoutMs).then((ok) => {
          if (!ok && token === currentSwitchToken && !options.silent) {
            showToast('字型暫時無法載入，已降級使用系統字體；連線後可再切換重試', 'info', 3500);
          }
        });
      }

      return { snapshot: activeSnapshot, superseded: false, cssLoaded: true };
    } catch (err) {
      if (token === currentSwitchToken) {
        notifyBusy(false);
        if (!options.silent) {
          const kind = classifyRuntimeLazyLoadError(err);
          const spec = getDocThemeErrorToast(kind, def.name);
          showToast(spec.message, spec.type, spec.duration);
        }
        console.error(`[DocTheme] 主題「${def.id}」CSS 載入失敗:`, err);
      }
      return {
        snapshot: activeSnapshot,
        superseded: token !== currentSwitchToken,
        cssLoaded: false,
      };
    } finally {
      if (token === currentSwitchToken) {
        pendingSwitchPromise = null;
      }
    }
  })();

  pendingSwitchPromise = switchTask.then((result) => result.snapshot);
  return switchTask;
}

/**
 * 同步取得目前已完成套用之文件主題原子快照。
 *
 * @returns 不可變主題快照物件
 */
export function getActiveThemeSnapshot(): ActiveThemeSnapshot {
  return activeSnapshot;
}

/**
 * 若目前正有主題 CSS Chunk 載入中，等待該最新切換完成後回傳一致之原子快照。
 *
 * 供 HTML / PNG 匯出器於點擊當下呼叫，確保 id、CSS、極性與 fontUrl 完全對應同一套主題。
 *
 * @returns 一致之不可變主題快照
 */
export async function awaitActiveThemeSnapshot(): Promise<ActiveThemeSnapshot> {
  if (pendingSwitchPromise) {
    try {
      await pendingSwitchPromise;
    } catch {
      // 載入失敗時回退至最後一個已成功套用之穩定快照
    }
  }
  return activeSnapshot;
}

/**
 * 取得目前作用中文件主題在指定介面明暗狀態下之實際渲染極性。
 *
 * @param chromeTheme 目前介面（工具列／編輯器）明暗狀態
 * @returns 實際極性（'dark' | 'light'）
 */
export function getActiveThemePolarity(chromeTheme: 'dark' | 'light'): 'dark' | 'light' {
  return resolveDocThemePolarity(activeSnapshot.id, chromeTheme);
}

/**
 * 等待所有進行中之字型 `<link>` 與 `document.fonts.ready` 就緒，並套用逾時上限以免離線或慢網阻塞匯出。
 *
 * @param timeoutMs 最大等待毫秒數，預設 3000ms
 */
export async function waitForFontsWithTimeout(timeoutMs: number = 3000): Promise<void> {
  if (typeof document === 'undefined') return;

  const fontLinkPromises = Array.from(pendingFontPromises.values());
  const readyTasks: Array<Promise<unknown>> = [...fontLinkPromises];

  const docFonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
  if (docFonts?.ready) {
    readyTasks.push(docFonts.ready.catch(() => undefined));
  }

  if (readyTasks.length === 0) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(readyTasks),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * 查詢目前是否有指定主題之字型 CSS 已成功載入。
 *
 * @param fontUrl Google Fonts `css2` URL
 * @returns 已載入回傳 true
 */
export function isThemeFontLoaded(fontUrl: string): boolean {
  return loadedFontUrls.has(fontUrl);
}

/**
 * 重置所有執行期主題狀態、快取與 `<style>` / `<link>` 節點（專供單元測試隔離環境使用）。
 */
export function resetDocThemeManagerForTest(): void {
  currentSwitchToken++;
  activeSnapshot = DEFAULT_SNAPSHOT;
  pendingSwitchPromise = null;
  loadedThemeCssCache.clear();
  pendingThemeCssPromises.clear();
  loadedFontUrls.clear();
  pendingFontPromises.clear();
  uiSyncListeners = [];
  busyListeners = [];

  if (typeof document !== 'undefined') {
    document.getElementById(ACTIVE_THEME_STYLE_ID)?.remove();
    document.querySelectorAll('link[data-doc-font-url]').forEach((el) => el.remove());
  }
}

/**
 * 建立單一主題選單選項 DOM 按鈕（`role="menuitemradio"`）。
 *
 * @param def 文件主題定義物件
 * @param isActive 是否為目前作用中主題
 * @returns 已組裝完成之按鈕元素
 */
function createMenuItemElement(def: DocThemeDefinition, isActive: boolean): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = isActive ? 'dropdown-item doc-theme-item active' : 'dropdown-item doc-theme-item';
  btn.setAttribute('role', 'menuitemradio');
  btn.setAttribute('aria-checked', String(isActive));
  btn.setAttribute('tabindex', '-1');
  btn.dataset.docTheme = def.id;

  const swatch = document.createElement('span');
  swatch.className = 'doc-theme-swatch';
  swatch.setAttribute('aria-hidden', 'true');
  swatch.style.backgroundColor = def.swatch.bg;
  swatch.style.borderColor = def.swatch.border;

  const swatchDot = document.createElement('span');
  swatchDot.className = 'doc-theme-swatch-dot';
  swatchDot.style.backgroundColor = def.swatch.accent;
  swatch.appendChild(swatchDot);

  const textWrap = document.createElement('div');
  textWrap.className = 'item-text';

  const titleEl = document.createElement('span');
  titleEl.className = 'item-title';
  titleEl.textContent = def.name;

  const descEl = document.createElement('span');
  descEl.className = 'item-desc';
  descEl.textContent = def.description;

  textWrap.append(titleEl, descEl);

  const checkEl = document.createElement('span');
  checkEl.className = 'doc-theme-check';
  checkEl.setAttribute('aria-hidden', 'true');
  checkEl.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

  btn.append(swatch, textWrap, checkEl);
  return btn;
}

/** 文件主題下拉選單 UI 控制介面 */
export interface DocThemeUIController {
  /** 關閉文件主題下拉選單 */
  closeMenu: (restoreFocus?: boolean) => void;
  /** 切換文件主題下拉選單開關狀態 */
  toggleMenu: () => void;
  /** 切換並套用指定文件主題 */
  selectTheme: (themeId: DocThemeId) => Promise<void>;
}

/**
 * 初始化頂部工具列之「文件主題」下拉選單、無障礙屬性、`Alt+S` 快捷鍵與鍵盤方向鍵導覽。
 *
 * @param layoutSwitcher 版面切換器實例（用於判斷純編輯／專注模式可見性與互斥關閉其他選單）
 * @param onAfterSwitch 主題切換完成後之可選回呼
 * @returns 下拉選單控制介面物件
 */
export function initDocThemeUI(
  layoutSwitcher: LayoutSwitcher,
  onAfterSwitch?: (snapshot: ActiveThemeSnapshot) => void
): DocThemeUIController {
  const wrapper = document.getElementById('doc-theme-dropdown-wrapper');
  const triggerBtn = document.getElementById('btn-doc-theme-dropdown') as HTMLButtonElement | null;
  const menu = document.getElementById('doc-theme-menu');
  const labelEl = document.getElementById('doc-theme-label');
  const spinnerEl = document.getElementById('doc-theme-spinner');

  // 確保預覽區初始掛載預設主題屬性
  applyDomThemeAttribute(activeSnapshot.id);

  if (!wrapper || !triggerBtn || !menu) {
    return {
      closeMenu: () => {},
      toggleMenu: () => {},
      selectTheme: async (themeId) => {
        const res = await applyDocumentTheme(themeId);
        if (!res.superseded && res.cssLoaded && onAfterSwitch) {
          onAfterSwitch(res.snapshot);
        }
      },
    };
  }

  // 依據 DOC_THEMES 單一資料來源動態生成選單選項
  menu.textContent = '';
  const items: HTMLButtonElement[] = DOC_THEMES.map((def) => {
    const item = createMenuItemElement(def, def.id === activeSnapshot.id);
    menu.appendChild(item);
    return item;
  });

  /**
   * 同步觸發按鈕文字、無障礙標籤與選單各選項之勾選狀態。
   *
   * @param snapshot 當前已套用之主題快照
   */
  const syncUI = (snapshot: ActiveThemeSnapshot) => {
    const def = getDocThemeDefinition(snapshot.id);
    if (labelEl) {
      labelEl.textContent = def.shortName;
    }
    triggerBtn.setAttribute(
      'aria-label',
      `切換文件主題 (Alt+S)：目前為「${def.name}」`
    );
    items.forEach((item) => {
      const active = item.dataset.docTheme === snapshot.id;
      item.classList.toggle('active', active);
      item.setAttribute('aria-checked', String(active));
    });
  };

  /**
   * 同步觸發按鈕之 `aria-busy` 狀態與旋轉圖示可見性。
   *
   * @param busy 是否正在載入主題 CSS Chunk
   */
  const syncBusy = (busy: boolean) => {
    triggerBtn.setAttribute('aria-busy', String(busy));
    triggerBtn.classList.toggle('is-loading', busy);
    if (spinnerEl) {
      spinnerEl.hidden = !busy;
    }
  };

  uiSyncListeners.push(syncUI);
  busyListeners.push(syncBusy);
  syncUI(activeSnapshot);
  syncBusy(false);

  /**
   * 關閉其他已展開之工具列下拉選單，避免多個浮層重疊。
   */
  const closeOtherMenus = () => {
    const exportMenu = document.getElementById('export-menu');
    const exportBtn = document.getElementById('btn-export-dropdown');
    const exportWrapper = exportBtn?.closest('.dropdown-wrapper');
    if (exportMenu) exportMenu.hidden = true;
    if (exportWrapper) exportWrapper.classList.remove('open');
    if (exportBtn) exportBtn.setAttribute('aria-expanded', 'false');
    layoutSwitcher.closeReadingModeMenu();
  };

  /**
   * 關閉文件主題選單。
   *
   * @param restoreFocus 是否將焦點歸還至觸發按鈕
   */
  const closeMenu = (restoreFocus: boolean = false) => {
    if (menu.hidden && !wrapper.classList.contains('open')) return;
    menu.hidden = true;
    wrapper.classList.remove('open');
    triggerBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      triggerBtn.focus();
    }
  };

  /**
   * 展開文件主題選單並聚焦至目前勾選項目。
   */
  const openMenu = () => {
    closeOtherMenus();
    menu.hidden = false;
    wrapper.classList.add('open');
    triggerBtn.setAttribute('aria-expanded', 'true');
    const currentItem = items.find((el) => el.dataset.docTheme === activeSnapshot.id) ?? items[0];
    currentItem?.focus();
  };

  /**
   * 切換文件主題選單開關狀態。
   */
  const toggleMenu = () => {
    if (menu.hidden) {
      openMenu();
    } else {
      closeMenu(true);
    }
  };

  /**
   * 選取並套用目標文件主題。
   *
   * @param themeId 目標主題識別碼
   */
  const selectTheme = async (themeId: DocThemeId) => {
    closeMenu(true);
    const result = await applyDocumentTheme(themeId);
    if (!result.superseded && result.cssLoaded && onAfterSwitch) {
      onAfterSwitch(result.snapshot);
    }
  };

  // 觸發按鈕點擊與鍵盤展開
  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) {
      openMenu();
    } else {
      closeMenu(false);
    }
  });

  triggerBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openMenu();
    }
  });

  // 選單項目點擊與完整鍵盤導覽（ArrowUp / ArrowDown / Home / End / Enter / Space / Escape）
  items.forEach((item, index) => {
    item.addEventListener('click', () => {
      const targetId = item.dataset.docTheme as DocThemeId | undefined;
      if (targetId) {
        void selectTheme(targetId);
      }
    });

    item.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(index + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(index - 1 + items.length) % items.length].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const targetId = item.dataset.docTheme as DocThemeId | undefined;
        if (targetId) {
          void selectTheme(targetId);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    });
  });

  // 點擊選單外部關閉
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (target instanceof Node && !wrapper.contains(target)) {
      closeMenu(false);
    }
  });

  // 全域快速鍵：Alt+S 切換開關文件主題選單（僅在選擇器可見、非專注模式、非 IME 組字中生效）
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 's' || e.key === 'S')) {
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      if (layoutSwitcher.getMode() === 'editor' || layoutSwitcher.isZenMode()) {
        return;
      }
      e.preventDefault();
      toggleMenu();
    }
  });

  // 切換至純編輯模式時自動收合選單
  layoutSwitcher.onModeChange((mode) => {
    if (mode === 'editor') {
      closeMenu(false);
    }
  });

  return { closeMenu, toggleMenu, selectTheme };
}
