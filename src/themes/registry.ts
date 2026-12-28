/**
 * 文件主題宣告式註冊表 (Single Source of Truth)
 *
 * 集中定義全站所有文件主題之中繼資料、Google Fonts css2 URL 與按需動態載入函式。
 * UI 下拉選單、執行期主題管理器與獨立 HTML 匯出器均共用本表，避免字型清單或主題定義分散漂移。
 */

/** 支援之文件主題識別碼聯集型別 */
export type DocThemeId = 'default' | 'muji' | 'editorial' | 'technical' | 'night';

/** 主題固有明暗極性：'auto' 代表跟隨介面 Alt+T；其餘代表主題自帶固定極性 */
export type DocThemePolarity = 'auto' | 'light' | 'dark';

/** 主題色彩預覽圓點規格 */
export interface DocThemeSwatch {
  /** 主題頁面底色 */
  bg: string;
  /** 主題強調色／裝飾色 */
  accent: string;
  /** 主題邊框色 */
  border: string;
}

/** 單一文件主題定義介面 */
export interface DocThemeDefinition {
  /** 主題唯一識別碼（對應 data-doc-theme 屬性與 chunk 名稱） */
  id: DocThemeId;
  /** 下拉選單顯示之完整名稱 */
  name: string;
  /** 工具列按鈕顯示之精簡名稱 */
  shortName: string;
  /** 主題固有明暗極性 */
  polarity: DocThemePolarity;
  /** 是否會於首次切換時向 Google Fonts 下載字型 */
  downloadsFonts: boolean;
  /** 選單副標說明（明暗狀態與字型下載行為） */
  description: string;
  /** 主題色票預覽設定 */
  swatch: DocThemeSwatch;
  /** 共用之 Google Fonts css2 URL（無須下載字型時為 null） */
  fontUrl: string | null;
  /** 主題 CSS Chunk 按需載入函式（預設主題已內嵌於 preview.css，故為 null） */
  loadCss: (() => Promise<string>) | null;
}

/**
 * 全站共用之系統無襯線字體堆疊（預設主題與全主題圖表字體共用，零外部下載）。
 */
export const SYSTEM_SANS_FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';

/**
 * 全站共用之系統等寬字體堆疊（預設主題與技術文件主題共用，零外部下載）。
 */
export const SYSTEM_MONO_FONT_STACK =
  'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/**
 * 共用 Google Fonts css2 URL 定義表（唯一來源，同步供應 App 執行期載入與 HTML 匯出 `<link>`）。
 *
 * 僅請求實際會使用之字重，並統一啟用 `display=swap` 避免文字長時間不可見。
 */
export const THEME_FONT_URLS = {
  /** 襯線標題（500/700）＋無襯線內文（400/500/700）＋等寬程式碼（400）：供無印紙感與夜讀共用 */
  sansSerifPack:
    'https://fonts.googleapis.com/css2?family=Google+Sans+Flex:wght@400;500;700&family=Intel+One+Mono:wght@400&family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700&family=STIX+Two+Text:wght@500;700&display=swap',
  /** 全襯線長文（400/500/700）＋等寬程式碼（400）：供出版襯線使用 */
  editorialSerifPack:
    'https://fonts.googleapis.com/css2?family=Intel+One+Mono:wght@400&family=Noto+Serif+TC:wght@400;500;700&family=STIX+Two+Text:wght@400;500;700&display=swap',
} as const;

/**
 * 全站支援之文件主題清單（順序即為下拉選單顯示順序）。
 */
export const DOC_THEMES: readonly DocThemeDefinition[] = [
  {
    id: 'default',
    name: '預設（Linear）',
    shortName: '預設',
    polarity: 'auto',
    downloadsFonts: false,
    description: '跟隨介面明暗・不下載字型',
    swatch: { bg: '#FFFFFF', accent: '#5E6AD2', border: '#D1D5DB' },
    fontUrl: null,
    loadCss: null,
  },
  {
    id: 'muji',
    name: '無印紙感',
    shortName: '無印紙感',
    polarity: 'light',
    downloadsFonts: true,
    description: '淺色・首次切換下載字型',
    swatch: { bg: '#FAF8F2', accent: '#CDBB83', border: '#90835C' },
    fontUrl: THEME_FONT_URLS.sansSerifPack,
    loadCss: () => import('../styles/themes/muji.css?inline').then((m) => m.default),
  },
  {
    id: 'editorial',
    name: '出版襯線',
    shortName: '出版襯線',
    polarity: 'light',
    downloadsFonts: true,
    description: '淺色・首次切換下載字型',
    swatch: { bg: '#FFFCF7', accent: '#7A3E2E', border: '#C9C0B1' },
    fontUrl: THEME_FONT_URLS.editorialSerifPack,
    loadCss: () => import('../styles/themes/editorial.css?inline').then((m) => m.default),
  },
  {
    id: 'technical',
    name: '技術文件',
    shortName: '技術文件',
    polarity: 'light',
    downloadsFonts: false,
    description: '淺色・不下載字型',
    swatch: { bg: '#FFFFFF', accent: '#0969DA', border: '#D1D9E0' },
    fontUrl: null,
    loadCss: () => import('../styles/themes/technical.css?inline').then((m) => m.default),
  },
  {
    id: 'night',
    name: '夜讀',
    shortName: '夜讀',
    polarity: 'dark',
    downloadsFonts: true,
    description: '深色・首次切換下載字型',
    swatch: { bg: '#1C1D20', accent: '#C9B382', border: '#4A4D55' },
    fontUrl: THEME_FONT_URLS.sansSerifPack,
    loadCss: () => import('../styles/themes/night.css?inline').then((m) => m.default),
  },
] as const;

/** 以主題 ID 索引之快速查詢對照表 */
const DOC_THEME_MAP = new Map<DocThemeId, DocThemeDefinition>(
  DOC_THEMES.map((theme) => [theme.id, theme])
);

/**
 * 依據識別碼取得對應之文件主題定義物件。
 *
 * @param id 文件主題識別碼
 * @returns 對應之主題定義物件；若查無則回退為預設主題
 */
export function getDocThemeDefinition(id: DocThemeId): DocThemeDefinition {
  return DOC_THEME_MAP.get(id) ?? DOC_THEMES[0];
}

/**
 * 解析指定文件主題在目前介面明暗狀態下實際呈現之極性。
 *
 * 僅 'default' 主題跟隨介面明暗（Alt+T），其餘主題一律維持其固有極性。
 *
 * @param id 文件主題識別碼
 * @param chromeTheme 目前介面（工具列／編輯器）之明暗狀態
 * @returns 實際渲染極性（'dark' | 'light'）
 */
export function resolveDocThemePolarity(
  id: DocThemeId,
  chromeTheme: 'dark' | 'light'
): 'dark' | 'light' {
  const def = getDocThemeDefinition(id);
  return def.polarity === 'auto' ? chromeTheme : def.polarity;
}
