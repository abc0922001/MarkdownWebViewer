import { getPreviewBaseCss, getPrintCss } from '../themes/base-css';
import {
  getDocThemeDefinition,
  resolveDocThemePolarity,
  type DocThemeId,
} from '../themes/registry';
import { getActiveThemeSnapshot, type ActiveThemeSnapshot } from '../themes/manager';

/** 獨立 HTML 匯出選項物件 */
export interface HtmlExportOptions {
  /** 目前介面（工具列／編輯器）明暗狀態（供 'default' 主題解析極性） */
  chromeTheme?: 'dark' | 'light';
  /** 一致之不可變文件主題原子快照（若省略則讀取目前作用中快照） */
  snapshot?: ActiveThemeSnapshot;
}

/**
 * 依據傳入參數解析 HTML 匯出所需之極性、文件主題 ID、CSS 與字型連結。
 *
 * @param themeOrOptions 舊版明暗字串或新版選項物件
 * @returns 正規化後之匯出主題參數
 */
function resolveExportTheme(themeOrOptions?: 'dark' | 'light' | HtmlExportOptions): {
  polarity: 'dark' | 'light';
  docThemeId: DocThemeId;
  themeCss: string;
  fontUrl: string | null;
} {
  const domChrome: 'dark' | 'light' =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';

  if (typeof themeOrOptions === 'string') {
    const polarity = themeOrOptions;
    return {
      polarity,
      docThemeId: 'default',
      themeCss: '',
      fontUrl: null,
    };
  }

  const chromeTheme = themeOrOptions?.chromeTheme ?? domChrome;
  const snapshot = themeOrOptions?.snapshot ?? getActiveThemeSnapshot();
  const def = getDocThemeDefinition(snapshot.id);
  const polarity = resolveDocThemePolarity(snapshot.id, chromeTheme);

  return {
    polarity,
    docThemeId: snapshot.id,
    themeCss: snapshot.css,
    fontUrl: snapshot.fontUrl ?? def.fontUrl,
  };
}

/**
 * 匯出單一獨立自給之 HTML 檔案（.html）。
 *
 * 嚴格遵守單一樣式來源原則：直接內嵌與預覽一致之 `preview.css`、`print.css`
 * 與當前文件主題 CSS（零複製、零漂移）；若該主題需下載字型，僅條件式輸出與 App 執行期
 * 完全相同之 Google Fonts `css2` `<link>`（不內嵌字型檔，離線開啟自動降級系統字體且排版保留）。
 *
 * @param previewElement 包含已渲染 Markdown 內容之預覽容器 DOM 節點
 * @param title 文件標題與下載檔名基準，預設為 'Document'
 * @param themeOrOptions 欲套用之明暗字串（相容舊介面）或 HTML 匯出選項物件
 * @throws 若無法自當前文件萃取單一來源 `preview.css` 或 `print.css` 時立即拋出錯誤
 */
export function exportHtml(
  previewElement: HTMLElement,
  title = 'Document',
  themeOrOptions?: 'dark' | 'light' | HtmlExportOptions
): void {
  // 先萃取單一來源樣式，若標記遺失直接拋錯，絕不產出無樣式之匯出檔
  const baseCss = getPreviewBaseCss();
  const printCss = getPrintCss();
  const { polarity, docThemeId, themeCss, fontUrl } = resolveExportTheme(themeOrOptions);

  const renderedContent = previewElement.innerHTML;
  const finalFilename = title.endsWith('.html') ? title : `${title.replace(/\.[^/.]+$/, '')}.html`;
  const hasKatex = renderedContent.includes('class="katex');

  const externalLinks: string[] = [];
  if (fontUrl) {
    externalLinks.push(
      `  <link rel="stylesheet" href="${escapeHtml(fontUrl)}" crossorigin="anonymous">`
    );
  }
  if (hasKatex) {
    externalLinks.push(
      '  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">'
    );
  }
  const externalLinksBlock = externalLinks.length > 0 ? `${externalLinks.join('\n')}\n` : '';

  const safeCss = [baseCss, themeCss, printCss]
    .filter(Boolean)
    .join('\n')
    .replace(/<\/style/gi, '<\\/style');

  // 組裝獨立 HTML 文件（body 背景綁定 var(--doc-bg)，並內嵌 print.css 白底覆寫規則）
  const standaloneHtml = `<!DOCTYPE html>
<html lang="zh-TW" class="${polarity}" data-doc-theme="${docThemeId}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
${externalLinksBlock}  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      background-color: var(--doc-bg);
      color: var(--doc-fg);
      color-scheme: var(--doc-color-scheme, ${polarity});
      min-height: 100%;
    }
    body {
      padding: 36px 40px;
      display: flex;
      justify-content: center;
      font-family: var(--doc-font-body);
    }
    @media (max-width: 768px) {
      body { padding: 20px 16px; }
    }
    ${safeCss}
  </style>
</head>
<body data-doc-theme="${docThemeId}">
  <main class="markdown-body markdown-container" data-doc-theme="${docThemeId}">
    ${renderedContent}
  </main>
</body>
</html>`;

  const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = finalFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 對文字字串進行 HTML 特殊符號跳脫處理，防止字串注入破壞標籤結構。
 *
 * @param text 欲跳脫處理之純文字字串
 * @returns 跳脫後的 HTML 安全字串
 */
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
