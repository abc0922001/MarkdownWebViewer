import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/editor.css';
import './styles/preview.css';
import './styles/dropdown.css';
import './styles/print.css';

/** 快取之 Markdown 渲染模組 Promise 實例，用於模組延遲載入 */
let markdownRendererPromise: Promise<typeof import('./renderer/markdown')> | null = null;

/**
 * 依需求非同步載入 Markdown 解析渲染引擎（包含 markdown-it、Highlight.js 與 DOMPurify）。
 *
 * 避免初次載入時同步載入大型解析套件，提升初始頁面渲染速度。
 *
 * @returns Markdown 解析模組之 Promise
 */
function getMarkdownRenderer() {
  if (!markdownRendererPromise) {
    markdownRendererPromise = import('./renderer/markdown').catch((err) => {
      markdownRendererPromise = null;
      throw err;
    });
  }
  return markdownRendererPromise;
}

import { LayoutSwitcher } from './layout/switcher';
import { PaneResizer } from './layout/resizer';
import { SyncScrollManager } from './layout/sync-scroll';
import { MarkdownEditor } from './editor/codemirror';
import { exportMarkdown } from './exporter/md-exporter';
import { exportPdf } from './exporter/pdf-exporter';
import { SAMPLE_MARKDOWN } from './utils/sample';
import { debounce } from './utils/debounce';
import { showToast } from './utils/toast';
import { fixMarkdownFormatting } from './utils/formatter';
import { initVersionBadge } from './utils/version';
import {
  classifyRuntimeLazyLoadError,
  markLazyFeatureLoaded,
  notifyLazyFeatureLoadFailure,
  PNG_EXPORT_ERROR_TOASTS,
} from './utils/lazy-notice';
import {
  awaitActiveThemeSnapshot,
  getActiveThemePolarity,
  getActiveThemeSnapshot,
  initDocThemeUI,
} from './themes/manager';

/**
 * 應用程式進入點，於 DOMContentLoaded 完成後初始化全站介面與各功能模組。
 */
document.addEventListener('DOMContentLoaded', () => {
  // 取得關鍵介面 DOM 節點
  const editorPane = document.getElementById('editor-pane')!;
  const editorMount = document.getElementById('codemirror-mount')!;
  const previewContent = document.getElementById('preview-content')!;
  const previewScrollContainer = document.getElementById('preview-scroll-container')!;
  const renderIndicator = document.getElementById('render-indicator')!;
  const docTitleInput = document.getElementById('doc-title-input') as HTMLInputElement;
  const btnFix = document.getElementById('btn-fix')!;
  const btnSample = document.getElementById('btn-sample')!;
  const btnImport = document.getElementById('btn-import')!;
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  const btnCopy = document.getElementById('btn-copy')!;
  const btnClear = document.getElementById('btn-clear')!;
  const btnEditorWrap = document.getElementById('btn-editor-wrap')!;
  const btnExportDropdown = document.getElementById('btn-export-dropdown')!;
  const exportMenu = document.getElementById('export-menu')!;
  const dropdownWrapper = btnExportDropdown.closest('.dropdown-wrapper')!;
  const btnThemeToggle = document.getElementById('btn-theme-toggle')!;
  const themeIconMoon = document.getElementById('theme-icon-moon')!;
  const themeIconSun = document.getElementById('theme-icon-sun')!;

  // 狀態列統計元素
  const statLines = document.getElementById('stat-lines')!;
  const statWords = document.getElementById('stat-words')!;
  const statChars = document.getElementById('stat-chars')!;
  const statCursor = document.getElementById('stat-cursor')!;

  /** 目前全站視覺主題（'dark' | 'light'），由 html 根節點 class 自動偵測初始狀態 */
  let currentTheme: 'dark' | 'light' = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  /** 是否存在未匯出之修改標記 */
  let isEdited = false;
  /** CodeMirror 6 編輯器核心實例 */
  let editorInstance: MarkdownEditor;
  /** 已按需載入之圖表渲染模組參考（維持冷啟動零載入，供版面／閱讀模式重排與主題同步使用） */
  let mermaidModuleRef: typeof import('./renderer/mermaid') | null = null;

  // 初始化主題切換按鈕圖示狀態
  themeIconMoon.style.display = currentTheme === 'dark' ? 'block' : 'none';
  themeIconSun.style.display = currentTheme === 'light' ? 'block' : 'none';

  /**
   * 取得目前編輯器內容。
   *
   * @returns 目前文件內容
   */
  const getEditorValue = (): string => {
    return editorInstance ? editorInstance.getValue() : '';
  };

  /**
   * 設定編輯器內容。
   *
   * @param text 欲寫入之 Markdown 內容
   */
  const setEditorValue = (text: string): void => {
    if (editorInstance) {
      editorInstance.setValue(text);
    }
  };

  /**
   * 更新狀態列的文件統計資料（行數、單字數、字元數）。
   */
  const updateMetrics = () => {
    if (!editorInstance) {
      statLines.textContent = '0 行';
      statWords.textContent = '0 字';
      statChars.textContent = '0 字元';
      return;
    }
    const { lines, words, chars } = editorInstance.getMetrics();
    statLines.textContent = `${lines} 行`;
    statWords.textContent = `${words} 字`;
    statChars.textContent = `${chars} 字元`;
  };

  /**
   * 更新右下角渲染狀態指示燈之外觀與文字。
   *
   * @param state 渲染狀態（'rendering' | 'synced' | 'error'）
   */
  const setRenderState = (state: 'rendering' | 'synced' | 'error') => {
    renderIndicator.className = `render-indicator ${state}`;
    const textEl = renderIndicator.querySelector('.status-text');
    if (textEl) {
      if (state === 'rendering') textEl.textContent = '轉譯中...';
      else if (state === 'synced') textEl.textContent = '已同步';
      else if (state === 'error') textEl.textContent = '解析錯誤';
    }
  };

  /**
   * 非同步執行 Markdown 解析與 Mermaid 圖表繪製管線。
   *
   * @param markdownText 待轉譯之 Markdown 原始文字
   */
  const doRender = async (markdownText: string) => {
    // 內容為空時直接呈現預設預留位置提示，避免耗損解析資源
    if (!markdownText || !markdownText.trim()) {
      previewContent.innerHTML = '<div class="empty-placeholder">開始輸入 Markdown 內容...</div>';
      setRenderState('synced');
      updateMetrics();
      return;
    }

    setRenderState('rendering');
    try {
      const { renderMarkdownToHtml, registerMarkdownHighlighter } = await getMarkdownRenderer();
      const html = renderMarkdownToHtml(markdownText);
      previewContent.innerHTML = html;

      // 僅於解析結果中包含帶語言標籤且尚待上色之程式碼區塊時才動態載入 Highlight.js（獨立隔離離線與跨版錯誤）
      if (previewContent.querySelector('code[data-hljs-lang]')) {
        try {
          const { renderCodeHighlight, isHighlighterLoaded } = await import('./renderer/code-highlight');
          let highlightLoadError: unknown;
          const highlightOk = await renderCodeHighlight(
            previewContent,
            registerMarkdownHighlighter,
            (err) => {
              highlightLoadError = err;
            }
          );
          if (isHighlighterLoaded()) {
            markLazyFeatureLoaded('highlight');
          } else if (!highlightOk) {
            notifyLazyFeatureLoadFailure('highlight', highlightLoadError);
          }
        } catch (err) {
          console.error('[Lazy Load] Highlight.js 載入失敗:', err);
          notifyLazyFeatureLoadFailure('highlight', err);
        }
      }

      // 僅於解析結果中包含 LaTeX 數學公式時才動態載入並渲染 KaTeX（獨立隔離離線與跨版錯誤）
      let katexSuccess = true;
      if (previewContent.querySelector('.katex-math, .katex-math-block')) {
        try {
          const { renderKatexMath, isKatexLoaded } = await import('./renderer/katex');
          let katexLoadError: unknown;
          const katexOk = await renderKatexMath(previewContent, (err) => {
            katexLoadError = err;
          });
          if (isKatexLoaded()) {
            markLazyFeatureLoaded('katex');
            katexSuccess = katexOk;
          } else if (!katexOk) {
            notifyLazyFeatureLoadFailure('katex', katexLoadError);
          }
        } catch (err) {
          console.error('[Lazy Load] KaTeX 載入失敗:', err);
          notifyLazyFeatureLoadFailure('katex', err);
        }
      }

      // 僅於解析結果中包含 Mermaid 圖表時才動態載入並渲染向量圖表（獨立隔離離線與跨版錯誤並傳入當前主題極性）
      let mermaidSuccess = true;
      if (previewContent.querySelector('.mermaid-diagram')) {
        try {
          const mermaidMod = await import('./renderer/mermaid');
          mermaidModuleRef = mermaidMod;
          const mermaidOk = await mermaidMod.renderMermaidDiagrams(
            previewContent,
            getActiveThemePolarity(currentTheme),
            (fallbackErr) => {
              notifyLazyFeatureLoadFailure('mermaid-fallback', fallbackErr);
            }
          );
          if (mermaidMod.isPeleLoaded()) {
            markLazyFeatureLoaded('mermaid');
            mermaidSuccess = mermaidOk;
          } else if (!mermaidOk) {
            notifyLazyFeatureLoadFailure('mermaid');
          }
          if (mermaidMod.isMermaidFallbackLoaded()) {
            markLazyFeatureLoaded('mermaid-fallback');
          }
        } catch (err) {
          console.error('[Lazy Load] Mermaid 引擎載入失敗:', err);
          notifyLazyFeatureLoadFailure('mermaid', err);
        }
      }
      setRenderState((mermaidSuccess && katexSuccess) ? 'synced' : 'error');
    } catch (err) {
      console.error('Rendering error:', err);
      setRenderState('error');
    }
    updateMetrics();
  };

  /**
   * 具備 120ms 防彈跳排程之渲染函式，確保連續打字時介面流暢不卡頓。
   */
  const debouncedRender = debounce((content: string) => {
    doRender(content);
  }, 120);

  // 初始化版面切換器與分隔條拖曳調整器
  const layoutSwitcher = new LayoutSwitcher();
  new PaneResizer();

  /**
   * 排程於下一畫格依容器實際寬度重排既有 Pele 圖表（僅在已載入圖表模組且存在 Pele 圖表時執行）。
   */
  const schedulePeleRelayout = () => {
    if (!mermaidModuleRef) return;
    if (!previewContent.querySelector('.mermaid-diagram[data-renderer="pele"]')) return;
    requestAnimationFrame(() => {
      if (!mermaidModuleRef) return;
      mermaidModuleRef.relayoutPeleDiagrams(previewContent);
    });
  };

  // 閱讀模式切換、版面切換（含自純編輯模式切回預覽）與視窗縮放（150ms debounce）皆觸發寬度重排
  layoutSwitcher.onReadingModeChange(() => schedulePeleRelayout());
  layoutSwitcher.onModeChange((mode) => {
    if (mode !== 'editor') {
      schedulePeleRelayout();
    }
  });
  window.addEventListener('resize', debounce(() => schedulePeleRelayout(), 150));

  // 初始化文件主題選擇器與按需載入管理器（與介面明暗 Alt+T 完全解耦）
  const docThemeUI = initDocThemeUI(layoutSwitcher);

  // 初始化版本徽章與快取檢查事件監聽
  initVersionBadge();

  // 立即初始化 CodeMirror 6 編輯器核心
  editorInstance = new MarkdownEditor(editorMount, '', {
    onChange: (content) => {
      isEdited = true;
      debouncedRender(content);
    },
    onCursorActivity: (line, col) => {
      statCursor.textContent = `行 ${line}, 欄 ${col}`;
    },
  }, currentTheme);

  // 初始化雙向等比捲動同步
  new SyncScrollManager(editorInstance.getScrollElement(), previewScrollContainer);

  // 網頁開啟後立即聚焦編輯器，使使用者無需任何額外點選即可直接輸入或按快速鍵貼上
  editorInstance.focus();
  requestAnimationFrame(() => {
    editorInstance.focus();
  });

  // 點選編輯區任何空白處或標題列時，自動聚焦編輯器
  editorPane.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    editorInstance.focus();
  });

  // 全域剪貼簿貼上支援：當焦點不在其他文字輸入元件且不在編輯器內時，自動將剪貼簿文字注入編輯器（純瀏覽模式下停用以免誤寫隱藏編輯器）
  window.addEventListener('paste', (e: ClipboardEvent) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)) {
      return;
    }
    if (editorMount.contains(active)) {
      return;
    }
    if (layoutSwitcher.getMode() === 'preview') {
      return;
    }
    const text = e.clipboardData?.getData('text/plain');
    if (text) {
      e.preventDefault();
      editorInstance.insertText(text);
      editorInstance.focus();
    }
  });

  // 全域鍵盤輸入支援：當焦點位於頁面非輸入區域時，使用者直接鍵入字元自動轉發並聚焦至編輯器（純瀏覽模式下停用以保留 Space 等瀏覽快速鍵）
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)) {
      return;
    }
    if (editorMount.contains(active)) {
      return;
    }
    if (layoutSwitcher.getMode() === 'preview') {
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key.length === 1) {
      e.preventDefault();
      editorInstance.insertText(e.key);
      editorInstance.focus();
    } else if (e.key === 'Enter') {
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      e.preventDefault();
      editorInstance.insertText('\n');
      editorInstance.focus();
    }
  });

  // 初始化靜態 HTML 預設狀態與統計資料
  setRenderState('synced');
  updateMetrics();

  // 於瀏覽器閒置時預先載入精簡後之 Markdown 核心解析器，維持首次貼上零延遲且避免未處理拒絕
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(() => {
      void getMarkdownRenderer().catch(() => {});
    });
  } else {
    setTimeout(() => {
      void getMarkdownRenderer().catch(() => {});
    }, 400);
  }

  /**
   * 執行 Markdown 自動排版修正流程。
   */
  const handleAutoFix = () => {
    const currentText = getEditorValue();
    if (!currentText.trim()) {
      showToast('編輯器為空，無須修正', 'info');
      return;
    }

    const { formatted, changed, fixesSummary } = fixMarkdownFormatting(currentText);
    if (changed) {
      setEditorValue(formatted);
      doRender(formatted);
      const summaryMsg = fixesSummary.length > 0 ? fixesSummary.join('、') : '排版格式';
      showToast(`✨ 已完成自動修正：${summaryMsg}`, 'success', 3000);
    } else {
      showToast('排版格式皆正確，無須調整', 'info');
    }
  };

  btnFix.addEventListener('click', handleAutoFix);

  // 全域快速鍵：Alt+F 執行智慧自動修正
  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      handleAutoFix();
    }
  });

  /**
   * 切換介面淺色與深色（Alt+T）：僅控制工具列、編輯器與「預設」文件主題。
   * 已選擇其他具固有明暗之文件主題時，不變更其主題樣式或重新繪製圖表。
   */
  const toggleTheme = () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    document.documentElement.className = currentTheme;
    const metaThemeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.content = currentTheme === 'light' ? '#FFFFFF' : '#0F1011';
    }
    if (editorInstance) editorInstance.setTheme(currentTheme);

    if (currentTheme === 'light') {
      themeIconMoon.style.display = 'none';
      themeIconSun.style.display = 'block';
      showToast('已切換介面為淺色模式', 'info');
    } else {
      themeIconMoon.style.display = 'block';
      themeIconSun.style.display = 'none';
      showToast('已切換介面為深色模式', 'info');
    }

    // 僅在「預設」文件主題時同步圖表極性：Pele 僅更新屬性與 CSS 變數（不重渲染），
    // 僅於預覽區確實存在官方 Mermaid Fallback 圖表時才針對該節點重繪。
    if (getActiveThemeSnapshot().id === 'default' && mermaidModuleRef) {
      const polarity = getActiveThemePolarity(currentTheme);
      mermaidModuleRef.syncPeleThemeAttributes(previewContent, polarity);
      if (previewContent.querySelector('.mermaid-diagram[data-renderer="mermaid-fallback"]')) {
        void mermaidModuleRef
          .rerenderMermaidFallbacks(previewContent, polarity, (fallbackErr) => {
            notifyLazyFeatureLoadFailure('mermaid-fallback', fallbackErr);
          })
          .then(() => {
            if (mermaidModuleRef?.isMermaidFallbackLoaded()) {
              markLazyFeatureLoaded('mermaid-fallback');
            }
          });
      }
    }
  };

  btnThemeToggle.addEventListener('click', toggleTheme);

  // 全域快速鍵：Alt+T 切換色彩主題
  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 't' || e.key === 'T')) {
      e.preventDefault();
      toggleTheme();
    }
  });

  // 工具列按鈕操作：載入範例模板
  btnSample.addEventListener('click', () => {
    setEditorValue(SAMPLE_MARKDOWN);
    docTitleInput.value = 'Untitled.md';
    doRender(SAMPLE_MARKDOWN);
    showToast('已載入範例模板', 'info');
  });

  // 工具列按鈕操作：開啟本機檔案
  btnImport.addEventListener('click', () => {
    fileInput.click();
  });

  fileInput.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement;
    if (target.files && target.files.length > 0) {
      const file = target.files[0];
      docTitleInput.value = file.name;
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result as string;
        if (typeof text === 'string') {
          setEditorValue(text);
          doRender(text);
          showToast(`已成功開啟：${file.name}`, 'success');
        }
      };
      reader.readAsText(file);
      target.value = ''; // 重置 input 供下次選取相同檔名
    }
  });

  // 工具列按鈕操作：複製 Markdown 內容至剪貼簿
  btnCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getEditorValue());
      showToast('已複製 Markdown 原始碼至剪貼簿', 'success');
    } catch {
      showToast('複製失敗，請檢查權限', 'error');
    }
  });

  // 工具列按鈕操作：清空編輯器
  btnClear.addEventListener('click', () => {
    setEditorValue('');
    doRender('');
    showToast('已清空編輯器內容', 'info');
  });

  // 工具列按鈕操作：切換自動換行
  btnEditorWrap.addEventListener('click', () => {
    if (editorInstance) {
      const isWrapped = editorInstance.toggleWrap();
      btnEditorWrap.classList.toggle('active', isWrapped);
      btnEditorWrap.setAttribute('aria-pressed', String(isWrapped));
      btnEditorWrap.textContent = isWrapped ? '自動換行' : '不換行';
    }
  });

  // 匯出下拉選單展開與收合控制
  btnExportDropdown.addEventListener('click', (e) => {
    e.stopPropagation();
    // 依據目前版面模式動態更新 PNG 圖片選項之可用狀態（純編輯模式下停用）
    const isEditorMode = layoutSwitcher.getMode() === 'editor';
    exportMenu.querySelectorAll<HTMLButtonElement>('.png-export-item').forEach((btn) => {
      btn.disabled = isEditorMode;
      btn.classList.toggle('disabled', isEditorMode);
      if (isEditorMode) {
        btn.title = '純編輯模式下預覽區未呈現，請切換至雙欄或純瀏覽模式';
      } else {
        btn.removeAttribute('title');
      }
    });

    const isOpen = dropdownWrapper.classList.toggle('open');
    exportMenu.hidden = !isOpen;
    btnExportDropdown.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
      layoutSwitcher.closeReadingModeMenu();
      docThemeUI.closeMenu(false);
    }
  });

  // 點選下拉選單外部自動關閉
  document.addEventListener('click', (e) => {
    if (!dropdownWrapper.contains(e.target as Node)) {
      dropdownWrapper.classList.remove('open');
      exportMenu.hidden = true;
      btnExportDropdown.setAttribute('aria-expanded', 'false');
    }
  });

  // 按 Escape 快速鍵時關閉匯出下拉選單
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (dropdownWrapper.classList.contains('open') || !exportMenu.hidden) {
        dropdownWrapper.classList.remove('open');
        exportMenu.hidden = true;
        btnExportDropdown.setAttribute('aria-expanded', 'false');
      }
    }
  });

  // 匯出格式選擇監聽（.md / .html / .pdf / .png）
  exportMenu.querySelectorAll<HTMLButtonElement>('.dropdown-item').forEach((item) => {
    item.addEventListener('click', async () => {
      const type = item.dataset.export;
      const filename = docTitleInput.value.trim() || 'Untitled.md';
      dropdownWrapper.classList.remove('open');
      exportMenu.hidden = true;

      if (type === 'md') {
        exportMarkdown(getEditorValue(), filename);
        showToast('已成功匯出 Markdown 檔案', 'success');
      } else if (type === 'html') {
        try {
          const [snapshot, { exportHtml }] = await Promise.all([
            awaitActiveThemeSnapshot(),
            import('./exporter/html-exporter'),
          ]);
          exportHtml(previewContent, filename, {
            chromeTheme: currentTheme,
            snapshot,
          });
          showToast('已成功匯出獨立 HTML 檔案', 'success');
        } catch (err) {
          console.error('[HTML Export Error]', err);
          showToast('匯出 HTML 失敗：樣式萃取異常', 'error');
        }
      } else if (type === 'pdf') {
        // 若處於純編輯模式，切換為雙欄以確保列印預覽區域正確呈現在 DOM 樹中
        const currentMode = layoutSwitcher.getMode();
        if (currentMode === 'editor') {
          layoutSwitcher.setMode('split');
        }
        showToast('準備列印 / 匯出 PDF...', 'info');
        setTimeout(() => exportPdf(), 100);
      } else if (type?.startsWith('png')) {
        // 檢查是否處於純編輯模式
        if (layoutSwitcher.getMode() === 'editor') {
          showToast('請先切換至雙欄或純瀏覽模式以預覽與匯出圖片', 'info');
          return;
        }

        // 檢查內容是否為空
        const text = getEditorValue().trim();
        if (!text) {
          showToast('內容為空，無法匯出圖片', 'info');
          return;
        }

        // 依據選項解析輸出寬度（手機直式 412px 適配 6.3 吋 18:9 / 平板直式 834px 適配 11 吋 4:3 / 自適應寬度）
        let width: number | 'auto' = 'auto';
        if (type === 'png-mobile') {
          width = 412;
        } else if (type === 'png-tablet') {
          width = 834;
        } else if (type === 'png-800') {
          width = 800;
        } else if (type === 'png-1200') {
          width = 1200;
        } else {
          width = 'auto';
        }
        showToast('正在產生 3x 高解析長圖...', 'info', 3000);

        try {
          const [snapshot, { exportPng }] = await Promise.all([
            awaitActiveThemeSnapshot(),
            import('./exporter/png-exporter'),
          ]);
          await exportPng(previewContent, {
            title: filename,
            theme: currentTheme,
            snapshot,
            width,
            pixelRatio: 3,
          });
          showToast('已成功匯出 PNG 圖片', 'success');
        } catch (err) {
          console.error('[PNG Export Error]', err);
          const kind = classifyRuntimeLazyLoadError(err);
          const spec = PNG_EXPORT_ERROR_TOASTS[kind];
          showToast(spec.message, spec.type, spec.duration);
        }
      }
    });
  });

  // 無痕暫態保護（Zero-Persistence）：離開或重新整理頁面前提示防誤觸
  window.addEventListener('beforeunload', (e) => {
    if (isEdited && getEditorValue().trim().length > 0) {
      e.preventDefault();
      e.returnValue = '您的內容尚未匯出，重新整理或離開將徹底抹除資料，確定要離開嗎？';
      return e.returnValue;
    }
  });
});
