/// <reference types="node" />
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applyDocumentTheme,
  awaitActiveThemeSnapshot,
  getActiveThemePolarity,
  getActiveThemeSnapshot,
  initDocThemeUI,
  isThemeFontLoaded,
  loadThemeFonts,
  resetDocThemeManagerForTest,
  waitForFontsWithTimeout,
} from './manager';
import { DOC_THEMES, THEME_FONT_URLS, getDocThemeDefinition, type DocThemeDefinition } from './registry';
import { getPreviewBaseCss, getPrintCss, setPreviewBaseCssOverride, setPrintCssOverride } from './base-css';
import { LayoutSwitcher } from '../layout/switcher';
import * as toastModule from '../utils/toast';
import * as versionModule from '../utils/version';

/**
 * 掛載完整工具列與預覽容器測試 DOM。
 */
function mountTestDom(): LayoutSwitcher {
  document.documentElement.className = 'light';
  document.body.innerHTML = `
    <div id="app" class="app-root" data-layout="split">
      <header class="app-header">
        <div class="header-controls">
          <div id="doc-theme-dropdown-wrapper" class="dropdown-wrapper doc-theme-dropdown-wrapper">
            <button type="button" id="btn-doc-theme-dropdown" class="action-btn doc-theme-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="doc-theme-menu" aria-keyshortcuts="Alt+S" aria-busy="false">
              <span id="doc-theme-label" class="doc-theme-text">預設</span>
              <span id="doc-theme-spinner" class="doc-theme-spinner" hidden></span>
            </button>
            <div id="doc-theme-menu" class="dropdown-menu" role="menu" hidden></div>
          </div>
          <div id="reading-mode-dropdown-wrapper" class="dropdown-wrapper reading-mode-dropdown-wrapper">
            <button id="btn-reading-mode-dropdown"></button>
            <div id="reading-mode-menu" class="dropdown-menu" hidden></div>
          </div>
          <button id="btn-zen-mode"></button>
          <div class="dropdown-wrapper">
            <button id="btn-export-dropdown"></button>
            <div id="export-menu" class="dropdown-menu" hidden></div>
          </div>
        </div>
        <div class="segmented-control">
          <div id="segmented-indicator"></div>
          <button id="btn-layout-editor" data-layout="editor"></button>
          <button id="btn-layout-split" class="active" data-layout="split"></button>
          <button id="btn-layout-preview" data-layout="preview"></button>
        </div>
      </header>
      <div id="zen-floating-pill" hidden></div>
      <main id="app-workspace" class="workspace" data-layout="split">
        <section id="editor-pane"></section>
        <section id="preview-pane">
          <div id="preview-scroll-container" class="preview-scroll-container" data-doc-theme="default">
            <article id="preview-content" class="markdown-body" data-doc-theme="default"></article>
          </div>
        </section>
      </main>
    </div>
  `;
  return new LayoutSwitcher();
}

describe('文件主題系統 (registry / base-css / manager)', () => {
  beforeEach(() => {
    resetDocThemeManagerForTest();
    setPreviewBaseCssOverride(null);
    setPrintCssOverride(null);
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetDocThemeManagerForTest();
    setPreviewBaseCssOverride(null);
    setPrintCssOverride(null);
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('預設狀態應零字型請求、零持久化儲存且極性跟隨介面', () => {
    mountTestDom();
    expect(getActiveThemeSnapshot().id).toBe('default');
    expect(getActiveThemeSnapshot().fontUrl).toBeNull();
    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(0);
    expect(getActiveThemePolarity('light')).toBe('light');
    expect(getActiveThemePolarity('dark')).toBe('dark');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('切換至技術文件（technical）不應建立任何 Google Fonts link', async () => {
    mountTestDom();
    const techDef = getDocThemeDefinition('technical') as DocThemeDefinition;
    const origLoadCss = techDef.loadCss;
    techDef.loadCss = async () => readFileSync(resolve('src/styles/themes/technical.css'), 'utf-8');
    try {
      const res = await applyDocumentTheme('technical', { silent: true });
      expect(res.cssLoaded).toBe(true);
      expect(res.superseded).toBe(false);
      expect(res.snapshot.id).toBe('technical');
      expect(res.snapshot.fontUrl).toBeNull();
      expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(0);
      expect(document.getElementById('preview-scroll-container')?.getAttribute('data-doc-theme')).toBe('technical');
      expect(document.getElementById('preview-content')?.getAttribute('data-doc-theme')).toBe('technical');
      expect(document.getElementById('active-doc-theme')?.textContent).toContain('[data-doc-theme="technical"]');
    } finally {
      techDef.loadCss = origLoadCss;
    }
  });

  it('切換至需字型主題時應建立 crossorigin="anonymous" link，切回已快取主題不重複發起', async () => {
    mountTestDom();
    const res = await applyDocumentTheme('muji', { silent: true });
    expect(res.cssLoaded).toBe(true);
    expect(res.snapshot.id).toBe('muji');

    const link = document.querySelector<HTMLLinkElement>('link[data-doc-font-url]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe(THEME_FONT_URLS.sansSerifPack);
    expect(link?.crossOrigin).toBe('anonymous');

    // 模擬字型樣式表成功載入
    link?.dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(isThemeFontLoaded(THEME_FONT_URLS.sansSerifPack)).toBe(true);

    // 切換至夜讀（共用同一份 sansSerifPack）不應新增第二個 link
    const nightRes = await applyDocumentTheme('night', { silent: true });
    expect(nightRes.cssLoaded).toBe(true);
    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(1);
    expect(getActiveThemePolarity('light')).toBe('dark');
    expect(getActiveThemePolarity('dark')).toBe('dark');
    expect(document.documentElement.className).toBe('light');
  });

  it('字型載入失敗或逾時應移除失敗 link、不永久快取且不阻斷主題 CSS 套用，恢復後可重試成功', async () => {
    const toastSpy = vi.spyOn(toastModule, 'showToast').mockImplementation(() => {});
    mountTestDom();

    const firstRes = await applyDocumentTheme('editorial');
    expect(firstRes.cssLoaded).toBe(true);
    expect(getActiveThemeSnapshot().id).toBe('editorial');

    // 模擬離線 error
    const firstLink = document.querySelector<HTMLLinkElement>('link[data-doc-font-url]');
    expect(firstLink).not.toBeNull();
    firstLink?.dispatchEvent(new Event('error'));
    await new Promise((r) => setTimeout(r, 0));

    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(0);
    expect(isThemeFontLoaded(THEME_FONT_URLS.editorialSerifPack)).toBe(false);
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('系統字體'), 'info', 3500);

    // 恢復連線後再次切換應能重新建立 link 並成功標記快取
    await applyDocumentTheme('default');
    await applyDocumentTheme('editorial', { silent: true });
    const retryLink = document.querySelector<HTMLLinkElement>('link[data-doc-font-url]');
    expect(retryLink).not.toBeNull();
    retryLink?.dispatchEvent(new Event('load'));
    await new Promise((r) => setTimeout(r, 0));
    expect(isThemeFontLoaded(THEME_FONT_URLS.editorialSerifPack)).toBe(true);
  });

  it('loadThemeFonts 逾時應自動清理失敗 link 並回傳 false', async () => {
    vi.useFakeTimers();
    const promise = loadThemeFonts('https://fonts.googleapis.com/css2?family=TimeoutTest', 200);
    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(1);

    vi.advanceTimersByTime(250);
    const ok = await promise;
    expect(ok).toBe(false);
    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(0);
    expect(isThemeFontLoaded('https://fonts.googleapis.com/css2?family=TimeoutTest')).toBe(false);
  });

  it('快速連續切換多套主題時應以最後一次為準，慢到的舊 CSS 不得覆蓋新主題', async () => {
    mountTestDom();
    const mujiDef = getDocThemeDefinition('muji') as DocThemeDefinition;
    const techDef = getDocThemeDefinition('technical') as DocThemeDefinition;
    const origLoadCss = mujiDef.loadCss;
    const origTechLoadCss = techDef.loadCss;

    let resolveMuji!: (css: string) => void;
    mujiDef.loadCss = () => new Promise<string>((resolve) => { resolveMuji = resolve; });
    techDef.loadCss = async () => readFileSync(resolve('src/styles/themes/technical.css'), 'utf-8');

    try {
      const slowMujiPromise = applyDocumentTheme('muji', { silent: true });
      const fastTechPromise = applyDocumentTheme('technical', { silent: true });

      const techRes = await fastTechPromise;
      expect(techRes.snapshot.id).toBe('technical');

      // 慢到的 muji CSS 此時才回傳
      resolveMuji('[data-doc-theme="muji"] { --doc-bg: #FAF8F2; }');
      const mujiRes = await slowMujiPromise;
      expect(mujiRes.superseded).toBe(true);
      expect(getActiveThemeSnapshot().id).toBe('technical');
      expect(document.getElementById('preview-content')?.getAttribute('data-doc-theme')).toBe('technical');
      expect(document.getElementById('active-doc-theme')?.textContent).toContain('[data-doc-theme="technical"]');
    } finally {
      mujiDef.loadCss = origLoadCss;
      techDef.loadCss = origTechLoadCss;
    }
  });

  it('aria-busy 應在主題 CSS 套用完成後立即結束，不等外部字型載入', async () => {
    const switcher = mountTestDom();
    initDocThemeUI(switcher);
    const triggerBtn = document.getElementById('btn-doc-theme-dropdown')!;

    await applyDocumentTheme('muji', { silent: true });
    // 此時外部 Google Fonts link 尚未觸發 load/error，但 aria-busy 必須已為 false
    expect(document.querySelectorAll('link[data-doc-font-url]').length).toBe(1);
    expect(triggerBtn.getAttribute('aria-busy')).toBe('false');
  });

  it('awaitActiveThemeSnapshot 應等待進行中之主題 CSS 切換完成後回傳一致快照', async () => {
    mountTestDom();
    const nightDef = getDocThemeDefinition('night') as DocThemeDefinition;
    const origLoadCss = nightDef.loadCss;

    let resolveNight!: (css: string) => void;
    nightDef.loadCss = () => new Promise<string>((resolve) => { resolveNight = resolve; });

    try {
      const switchPromise = applyDocumentTheme('night', { silent: true });
      const snapshotPromise = awaitActiveThemeSnapshot();
      resolveNight('[data-doc-theme="night"] { --doc-bg: #1C1D20; }');

      const [switchRes, snap] = await Promise.all([switchPromise, snapshotPromise]);
      expect(switchRes.cssLoaded).toBe(true);
      expect(snap.id).toBe('night');
      expect(snap.css).toContain('#1C1D20');
      expect(snap.fontUrl).toBe(THEME_FONT_URLS.sansSerifPack);
    } finally {
      nightDef.loadCss = origLoadCss;
    }
  });

  it('waitForFontsWithTimeout 在字型永遠 pending 時應於逾時後正常解除而不卡住', async () => {
    vi.useFakeTimers();
    const pendingLink = loadThemeFonts('https://fonts.googleapis.com/css2?family=NeverLoads', 10000);
    const waitPromise = waitForFontsWithTimeout(150);

    vi.advanceTimersByTime(160);
    await expect(waitPromise).resolves.toBeUndefined();

    // 清理測試掛載之計時器
    vi.advanceTimersByTime(10000);
    await pendingLink;
  });

  it('Alt+S 切換選單開關、純編輯與專注模式不觸發，且支援方向鍵/Home/End/Esc/點擊外部關閉', async () => {
    const switcher = mountTestDom();
    initDocThemeUI(switcher);

    const triggerBtn = document.getElementById('btn-doc-theme-dropdown')!;
    const menu = document.getElementById('doc-theme-menu')!;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    expect(items.length).toBe(DOC_THEMES.length);
    expect(items[0].getAttribute('aria-checked')).toBe('true');

    // Alt+S 展開
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(false);
    expect(triggerBtn.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);

    // ArrowDown / End / Home 導覽
    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(items[items.length - 1]);
    items[items.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    // Esc 關閉並歸還焦點
    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(triggerBtn);

    // 再次按 Alt+S 展開，點選外部關閉
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(menu.hidden).toBe(true);

    // 再按 Alt+S 開啟後再次按 Alt+S 應切換為關閉
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(true);

    // 純編輯模式不觸發 Alt+S
    switcher.setMode('editor');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(true);

    // 專注閱讀模式不觸發 Alt+S
    switcher.setMode('preview');
    switcher.setZenMode(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true }));
    expect(menu.hidden).toBe(true);

    // IME 組字中不觸發 Alt+S
    switcher.setZenMode(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, isComposing: true }));
    expect(menu.hidden).toBe(true);
  });

  it('base-css 萃取失敗時應明確拋出例外，絕不靜默回傳空字串', () => {
    expect(() => getPreviewBaseCss()).toThrow(/doc-base-css/);
    expect(() => getPrintCss()).toThrow(/doc-print-css/);

    // 存在對應 <style> 節點時應正確萃取
    const baseStyle = document.createElement('style');
    baseStyle.id = 'doc-base-css';
    baseStyle.textContent = '.markdown-body{color:red}';
    const printStyle = document.createElement('style');
    printStyle.id = 'doc-print-css';
    printStyle.textContent = '@media print{body{color:black}}';
    document.head.append(baseStyle, printStyle);
    expect(getPreviewBaseCss()).toBe('.markdown-body{color:red}');
    expect(getPrintCss()).toBe('@media print{body{color:black}}');
  });

  it('主題 CSS 跨版動態匯入失敗且已偵測待更新時應提示重新整理，不應誤導為連線後可重試', async () => {
    const toastSpy = vi.spyOn(toastModule, 'showToast').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(versionModule, 'isAppUpdatePending').mockReturnValue(true);
    mountTestDom();

    const mujiDef = getDocThemeDefinition('muji') as DocThemeDefinition;
    const origLoadCss = mujiDef.loadCss;
    mujiDef.loadCss = () =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module: ./doc-theme-muji-old.js'));

    try {
      const res = await applyDocumentTheme('muji');
      expect(res.cssLoaded).toBe(false);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(toastSpy).toHaveBeenCalledWith(
        expect.stringContaining('重新整理頁面'),
        'error',
        6000
      );
      expect(toastSpy.mock.calls[0][0]).not.toContain('連線後可重試');
    } finally {
      mujiDef.loadCss = origLoadCss;
    }
  });
});
