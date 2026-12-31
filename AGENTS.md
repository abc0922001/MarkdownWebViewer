# MarkdownWebViewer — AI Agent 專案規範、架構指引與開發交接手冊 (AGENTS.md)

本文件為所有參與 **MarkdownWebViewer** 開發與維護之 AI Agent（LLM）的**唯一權威上下文指引、架構規範與工作交接手冊**。任何 AI Agent 在進行探索、修改程式碼、新增功能、修復缺陷或撰寫文件前，必須完整閱讀並嚴格遵守本文件之規範。

---

## 🧭 說明文件雙軌制分工 (Documentation Split Policy)

本專案之說明文件明確劃分為「**使用者面向**」與「**AI Agent / 開發者面向**」兩個獨立檔案，修改時請嚴守邊界：

| 文件路徑 | 目標受眾 | 核心職責與內容範疇 | 維護原則 |
| :--- | :--- | :--- | :--- |
| **[`README.md`](README.md)** | **終端使用者 (End Users)** | 專案介紹、快速上手教學、介面按鈕導覽、功能詳解、鍵盤快速鍵與常見問題 (FAQ)。 | **禁止**放入程式碼架構樹、內部演算法實作細節、套件版本表、`npm` 建置指令或工程規範。語言須直覺易懂、以使用者操作體驗為核心。 |
| **[`AGENTS.md`](AGENTS.md)** | **AI Agent / 開發工程師** | 技術選型、專案目錄結構、核心子系統演算法、設計系統對齊、開發工作交接紀錄、建置與測試指令、工程約束與 Git Commit 協定。 | 任何涉及內部架構、模組介面、修復規則、測試套件或開發流程的變更，皆須同步更新本文件以確保後續交接零斷層。 |
| **[`DESIGN.md`](DESIGN.md)** | **UI / 視覺規範參考** | Linear Design System 色彩階梯、邊框、字型、圓角與陰影之權威 Design Tokens 定義。 | 所有 CSS 變數（`src/styles/tokens.css`）與元件視覺調整均須嚴格對齊此規格。 |

---

## 📌 專案核心定位與架構不變量 (Core Identity & Architectural Invariants)

**MarkdownWebViewer** 是一套基於 **Linear Design System (`DESIGN.md`)** 規格打造的純前端靜態 Markdown、Mermaid 圖表與 LaTeX 數學公式即時檢視與排版工具。

在任何開發迭代中，以下 **6 大架構不變量（Invariants）** 絕對不可違反：
1. **嚴格無痕暫態生命週期 (Zero-Persistence)**：全流程純記憶體操作，**絕對禁止**使用 `localStorage`、`sessionStorage`、`IndexedDB` 或 `Cookie` 儲存任何使用者文件內容或狀態。
2. **極致冷啟動與依需求非同步載入 (Cold-Start & On-Demand Loading)**：維持 Lighthouse 全項滿分（100/100）。CodeMirror 6 即刻掛載並自動聚焦（Zero-Friction UX），而大型渲染引擎（Pele 圖表引擎、官方 mermaid Fallback、KaTeX、highlight.js、html-to-image）僅在偵測到實際需求時才動態載入。
3. **單一內嵌 CSS 零渲染阻斷 (`inlineCssPlugin`)**：所有樣式表統一由 `src/main.ts` 匯入，建置期透過 `vite.config.ts` 自訂外掛直接內嵌至 `index.html` 的 `<style>` 標籤中，消除外部 CSS 請求。
4. **相對路徑部署相容性 (`base: './'`)**：確保靜態產物（`dist/`）部署於 GitHub Pages 任意子路徑或離線環境時，所有 JS、WASM 與圖示資源皆能正確載入。
5. **100% 正體中文 JSDoc 註解覆蓋率**：所有公開與內部函式、類別、介面、型別及設定檔皆須具備詳盡之繁體中文（zh-TW）JSDoc。
6. **嚴格靜態型別安全**：啟用 TypeScript 嚴格模式（`noImplicitAny`），禁止隨意使用 `any`。

---

## 🛠️ 技術選型矩陣 (Tech Stack & Dependencies)

| 領域 / 模組 | 選用技術 | 版本 | 職責與架構選型理由 |
| :--- | :--- | :--- | :--- |
| **建置工具 / 語言** | Vite + TypeScript | Vite 8.4 / TS 7.1 | 極速 HMR、原生 ES 模組、Rollup 自訂分包與靜態型別安全 |
| **PWA / Service Worker** | vite-plugin-pwa | 2.0.x | 基於 Workbox 僅預快取核心 Shell/編輯器/Markdown 核心/HTML 匯出器與唯一靜態檔（2 MiB 硬上限，超限與重複直接失敗）；所有按需懶載入資產排除預快取並改走執行期 `CacheFirst` |
| **編輯器核心** | CodeMirror 6 | 6.x | 模組化設計、輕量，透過 `Compartment` 支援不重建 DOM 的主題、語法高亮與自動換行動態重配（直接相依為 `@codemirror/*` 子套件與 `@lezer/highlight` 語法高亮標籤） |
| **Markdown 解析** | markdown-it | 15.2.x | 高效符合 CommonMark/GFM 規範，透過自訂 AST 外掛擴充 LaTeX 公式、GFM Alerts 與 Tasklists |
| **向量圖表編譯** | Pele (`obsidianmd/pele`) + mermaid (Fallback) | 1.13.0 / 13.0.0 | **主力採用純 JS 零 runtime 相依之全包 `pele`（獨立打包為單一 `pele-*.js` Chunk，精確鎖定版本）同步渲染**，透過 `--pele-*` 單一來源對接 `--doc-*` 零延遲切換主題；僅於 Pele 解析失敗或不支援該圖表類型（如 `zenuml`、`json`、`yaml`）時，才動態匯入（Dynamic Import）官方 `mermaid` 模組化分包作為備援渲染（Issue #23 / #24） |
| **數學公式引擎** | KaTeX | 0.19.x | **動態延遲非同步載入（Dynamic Import）**，出版級 LaTeX 數學排版，未含公式時維持 0 KB 負擔 |
| **程式碼語法高亮** | highlight.js | 11.13.x | **動態延遲非同步載入（`code-highlight.ts`）**，採用 `lib/common` 語言子集獨立分包為 `highlight-*.js`，僅於預覽出現帶語言標籤之程式碼區塊時載入並原地補色 |
| **安全消毒過濾** | DOMPurify | 3.5.x | 嚴格防禦 XSS 攻擊，自訂 SVG、MathML 與 `data-*` 屬性白名單保留向量圖表與公式節點 |
| **圖片渲染引擎** | html-to-image | 2.3.x | **動態延遲非同步載入**，於離屏沙盒深層複製並無損繪製 3x Retina 超高解析度 PNG 長圖 |
| **介面與警示圖示** | 內嵌 SVG（Lucide 風格） | 零外部相依 | 以純靜態 SVG 字串內嵌於 `index.html` 與 GFM Alerts 標題圖示，免除外部圖示套件相依 |
| **程式碼壓縮** | terser | 5.51.x | 生產環境 Minification，自動清除 `debugger` 符號以縮減產物體積 |
| **單元測試框架** | Vitest + jsdom | Vitest 5.1 / jsdom 31 | 完整涵蓋格式修復、AST 解析、Pele 圖表與重排、KaTeX、匯出器、版面狀態機與版本檢查之自動化測試 |
| **CI/CD 自動化** | GitHub Actions | v5 / v7 (Node 26 LTS) | Push 至 `main` 分支自動執行 `npm run build` 並部署至 GitHub Pages |

---

## 📂 專案完整目錄結構與模組職責 (Project Structure)

```
MarkdownWebViewer/
├── .github/
│   └── workflows/
│       └── deploy.yml                  # GitHub Actions 自動建置並部署至 GitHub Pages
├── dist/                               # 生產環境編譯輸出目錄 (gitignored)
├── issue/                              # 本機除錯與測試素材暫存目錄 (gitignored，嚴禁提交)
├── public/
│   └── robots.txt                      # 搜尋引擎檢索規範設定
├── src/
│   ├── editor/
│   │   └── codemirror.ts               # CodeMirror 6 實例封裝、Linear 深淺主題、Compartments、拖曳檔案載入、統計指標
│   ├── exporter/
│   │   ├── html-exporter.ts            # 封裝單一自給離線 .html 檔案 (內嵌全套 CSS、Pele/Mermaid SVG 與 --pele-* 變數)
│   │   ├── html-exporter.test.ts       # HTML 匯出器單元測試 (驗證樣式內嵌、主題與 XSS 安全)
│   │   ├── md-exporter.ts              # UTF-8 Blob 匯出純文字 .md 檔案 (含 URL.revokeObjectURL 記憶體釋放)
│   │   ├── pdf-exporter.ts             # window.print() 搭配 @media print 高對比白底列印觸發器
│   │   ├── png-exporter.ts             # html-to-image 3x 超高解析度長圖匯出 (離屏沙盒/三種寬度/主題同步/時間戳記命名)
│   │   └── png-exporter.test.ts        # PNG 匯出器單元測試 (驗證離屏沙盒尺寸、主題配色與檔名格式化)
│   ├── layout/
│   │   ├── resizer.ts                  # 中央分割條滑鼠/觸控拖曳與寬度比例限制 (15% ~ 85%)
│   │   ├── switcher.ts                 # 三態版面狀態機 (Alt+1/2/3)、閱讀視圖模式 (Alt+M) 與專注閱讀模式 (Alt+Z)
│   │   ├── switcher.test.ts            # 版面切換器與閱讀模式狀態機單元測試
│   │   └── sync-scroll.ts              # 雙向等比捲動同步與 isEditorScrolling / isPreviewScrolling 互斥鎖 (rAF 節流)
│   ├── renderer/
│   │   ├── code-highlight.ts           # Highlight.js 按需動態載入、同步註冊、原地補色、未知語言收斂與失敗重試
│   │   ├── code-highlight.test.ts      # Highlight.js 懶載入、降級結構一致性、未知語言與離線重試單元測試
│   │   ├── katex.ts                    # 依需求動態載入 katex、512 筆記憶體 LRU 快取、失敗重試與錯誤邊界
│   │   ├── katex.test.ts               # KaTeX 渲染管線、快取淘汰、失敗重試與錯誤防禦單元測試
│   │   ├── markdown.ts                 # markdown-it 實例、可註冊高亮掛鉤、GFM Alerts/Tasklists 外掛、LaTeX 解析、DOMPurify 消毒
│   │   ├── markdown.test.ts            # Markdown 解析、GFM Alerts 巢狀、公式識別與 XSS 消毒單元測試
│   │   ├── mermaid.ts                  # 雙層圖表渲染管線：Pele (純 JS) 主力 + WeakMap 模型重排 + 官方 mermaid 懶載入 Fallback + PeleError 錯誤邊界
│   │   └── mermaid.test.ts             # Pele 與官方 mermaid Fallback 渲染、重排、主題零重渲染、隔離與離線恢復單元測試
│   ├── styles/
│   │   ├── base.css                    # 全域 Reset、自訂捲軸、Toast 動畫、[hidden] 全域強制保護
│   │   ├── dropdown.css                # Linear 懸浮選單、文件主題色票/勾選樣式、匯出選單與閱讀模式選單彈出動畫
│   │   ├── editor.css                  # CodeMirror 6 自訂樣式與 Gutters
│   │   ├── layout.css                  # 頂部工具列、雙欄容器、專注模式懸浮膠囊、狀態列與響應式斷點
│   │   ├── preview.css                 # 單一來源文件排版核心、預設 Linear --doc-* tokens、常駐連結底線與 834px/412px 閱讀/PNG 共用規格
│   │   ├── print.css                   # 單一來源 @media print 顏色覆寫規則（保留主題排版結構，強制白底高對比與 Pele/Mermaid 列印變數）
│   │   ├── tokens.css                  # DESIGN.md 權威介面 Design Tokens 與純系統字體堆疊（零冷啟動字型下載）
│   │   └── themes/                     # 按需載入之文件主題 CSS（獨立分包為 doc-theme-*.js，排除於 Precache）
│   │       ├── editorial.css           # 出版襯線（全襯線 17px/1.92、38ic 版心）
│   │       ├── muji.css                # 無印紙感（#FAF8F2、#CDBB83 填色、#90835C 強調線、襯線標題 16px/1.82）
│   │       ├── night.css               # 夜讀（#1C1D20 柔和深灰、襯線標題 16px/1.82、font-weight: 400）
│   │       └── technical.css           # 技術文件（GitHub 密度與藍色連結 15px/1.65、純系統字體）
│   ├── themes/
│   │   ├── base-css.ts                 # 單一來源 preview.css 與 print.css 標記萃取器（失敗立即拋錯）
│   │   ├── manager.ts                  # 文件主題按需載入、Token 防競態、非阻塞字型載入與 Alt+S 鍵盤無障礙選單
│   │   ├── manager.test.ts             # 文件主題載入、快取、競態、離線降級、解耦、零持久化與鍵盤操作測試
│   │   └── registry.ts                 # DOC_THEMES 宣告表與共用 Google Fonts css2 URL 唯一來源
│   ├── utils/
│   │   ├── build-guards.ts             # 建置期純函式防呆：KaTeX 舊字型剝除與 PWA Precache 完整性斷言
│   │   ├── build-guards.test.ts        # 建置期字型剝除、Precache 防呆與離線單次 Toast 節流測試
│   │   ├── debounce.ts                 # 120ms 防彈跳排程器
│   │   ├── formatter.ts                # AI / Gemini Markdown 壞格式智慧修復引擎 (11 大階段管線)
│   │   ├── formatter.test.ts           # 自動修正引擎完整回歸測試套件 (涵蓋雙重連結、粗體連結錯位、巢狀縮排、斜體保護、表格與數學符號)
│   │   ├── lazy-notice.ts              # 按需模組離線載入失敗單次 Toast 節流與恢復重置模組
│   │   ├── sample.ts                   # 初始範例 Markdown 模板 (含流程圖、時序圖、表格、程式碼、公式、GFM Alerts)
│   │   ├── toast.ts                    # 非侵入式 Toast 輕量通知模組 (支援 success / info / error)
│   │   ├── version.ts                  # 全站版本號、Commit 雜湊、建置時間注入與 Service Worker 快取更新檢查模組
│   │   └── version.test.ts             # 版本資訊格式化與 Service Worker 更新檢查單元測試
│   ├── main.ts                         # 應用程式進入點：即刻掛載與自動聚焦、全域貼上轉發、渲染管線、快速鍵與事件綁定
│   └── vite-env.d.ts                   # Vite 環境變數與全域編譯常數 (__APP_VERSION__ 等) 型別宣告
├── .gitignore                          # Git 忽略清單 (node_modules, dist, issue/)
├── AGENTS.md                           # 本文件 (AI Agent 專案規範、架構指引與開發交接手冊)
├── DESIGN.md                           # Linear 設計系統權威分析與 Token 定義文件
├── index.html                          # 靜態 HTML Shell (含 %APP_VERSION% 預留位置、結構化語意標籤與 SEO meta)
├── package.json                        # 專案相依套件、腳本與單一版本號來源 (Single Source of Truth)
├── plan.md                             # 產品初始架構與規格計畫書
├── README.md                           # 終端使用者專用之產品介紹、操作說明與功能指南
├── tsconfig.json                       # TypeScript 嚴格編譯設定
├── vite.config.ts                      # Vite 相對路徑建置、inlineCssPlugin、Workbox PWA 快取（排除 mermaid-fallback-* 預快取改執行期快取）與 manualChunks 分包
└── vitest.config.ts                    # Vitest 單元測試環境設定 (jsdom)
```

---

## ⚡ 核心子系統演算法與實作規格 (Core Subsystems & Algorithms)

### 1. 極速冷啟動、全域輸入攔截與非同步渲染管線 (`src/main.ts`, `vite.config.ts`)
* **CodeMirror 6 即刻掛載與零阻力輸入 (Zero-Friction UX)**：
  * 網頁啟動時立即初始化 `MarkdownEditor` 並執行 `editor.focus()`。
  * 綁定全域 `paste` 監聽器與全域 `keydown` 可列印字元轉發：當焦點不在 `<input>` / `<textarea>` 且不在編輯器內（例如剛切換至「純瀏覽」模式或點擊空白處）時，使用者直接按 `Ctrl/Cmd + V` 貼上或打字，內容會自動寫入編輯器並觸發預覽更新。
* **Markdown 解析器閒置預擷取**：保留 `requestIdleCallback`（降級為 `setTimeout(..., 400)`）於背景預先載入已精簡至約 149 KB 之 `src/renderer/markdown.ts`（`getMarkdownRenderer` 失敗時重置 Promise 並補齊 `.catch(() => {})`，確保首次貼上零延遲且無未處理拒絕）。
* **PWA Precache 瘦身與離線錯誤隔離 (`vite.config.ts`, `src/utils/build-guards.ts`, `src/utils/lazy-notice.ts`)**：
  * 移除 `includeAssets` 並設 `includeManifestIcons: false`，統一由 `globPatterns: ['**/*.{js,css,html,svg,png,ico,txt}']` 單一管道收集以消除 `public/` 靜態檔重複登錄；`maximumFileSizeToCacheInBytes` 收斂為 2 MiB 且 `showMaximumFileSizeToCacheInBytesWarning: false`（超限即令 build 失敗）。
  * `stripKatexLegacyFontsPlugin` 於 build 階段自 `katex.min.css` 嚴格剝除 `.woff`/`.ttf`（僅留 `.woff2`，不影響獨立 HTML 匯出之 jsDelivr CDN `<link>`），上游格式變動立即拋錯；`verifyPwaPrecachePlugin` 於 `closeBundle` 斷言零重複、6 個靜態檔與 `html-exporter` 各保留 1 筆、懶載入資產零外洩、且 `dist/` 無 `.woff`/`.ttf`。
  * `pele-diagram-assets`、`mermaid-fallback-chunks`、`katex-assets`、`highlight-chunks`、`png-exporter-chunks`、`doc-theme-chunks` 全部排除 Precache 改走執行期 `CacheFirst`（`statuses: [200]`），`html-to-image` 獨立命名為 `html-to-image-*.js`。
  * `doRender` 將 `code-highlight`、`katex`、`mermaid` 包裹於各自獨立 `try/catch` 中，搭配 `lazy-notice.ts` 確保同一模組連續離線失敗僅首次跳出 1 次 Toast，且連線恢復載入成功後自動重置旗標；`toggleTheme()` 不再無條件 `import('./renderer/mermaid')`。
* **建置期 CSS 內嵌與版本替換 (`inlineCssPlugin` in `vite.config.ts`)**：
  * 於 `transformIndexHtml` 階段將 `%APP_VERSION%` 替換為 `pkg.version`，並將產出的 `.css` 資產直接替換為 `<style>...</style>` 內嵌標籤，隨後自 bundle 中移除獨立 CSS 檔案。
  * 透過 Vite `define` 注入 `__APP_VERSION__`、`__COMMIT_HASH__`（由 `git rev-parse --short HEAD` 取得）與 `__BUILD_TIME__`。

### 2. Pele (純 JS) 主力與官方 Mermaid 懶載入 Fallback 雙層圖表管線 (`src/renderer/mermaid.ts`)
* **全包入口點與單一懶載入 Chunk 選型**：
  * 採用全包 `pele`（精確鎖定 `1.13.0`）並透過 Rollup `manualChunks` 獨立為單一 `assets/pele-*.js` Chunk（排除 Precache、走執行期 `CacheFirst` `pele-diagram-assets`），涵蓋 Mermaid 12.1.0 全部 33 種內建圖表類型；相較 `pele/lazy`（87 個子檔）可確保連線預覽任一圖表後離線環境下所有圖表類型皆立即可用，且避免 `pele/core` 遺漏類型時誤觸 2.58 MB 官方 fallback。
* **`parse()` + `render()` 同步管線與 `WeakMap` 快取重排**：
  * 不使用預設啟用縮放浮層 UI 的 `mount()`，改為 `parse(trimmedCode)` + `render(model, options)`，保留完整 Fallback 控制與零額外 DOM 節點；並以 `WeakMap<HTMLElement, CachedPeleDiagram>` 快取已解析模型供免重新 parse 重排。
  * 渲染參數統一鎖定 `fontFamily: SYSTEM_SANS_FONT_STACK`、`fontFamilyMono: SYSTEM_MONO_FONT_STACK` 以確保全主題標籤量測精準一致；啟用 `responsive: true`、`autoDirection: true`、`directionBreakpoint: 640`。
  * **`autoDirection` 預期行為**：`directionBreakpoint: 640` 依容器實際內寬於**全模式通用（不限於閱讀模式）**，包含桌面雙欄分割模式下預覽窗格內寬 `< 640px` 時；Pele 僅在橫向圖表自然寬度超出容器且直向排版確實較窄時才自動轉為直向，短小且放得下的橫向圖表維持原方向。
  * **`relayoutPeleDiagrams` 觸發時機**：由閱讀模式切換（`onReadingModeChange`）、版面模式切換（`onModeChange`，切回 `split` / `preview` 時處理於純編輯模式寬度為 0 下渲染之圖表）與視窗縮放（`window.resize` 150ms debounce）觸發；**中央分隔線拖曳不主動重排**，且寬度差異 `< 2px` 時直接跳過。
* **`--pele-*` CSS 變數單一來源對接與零重渲染主題切換**：
  * 在 `src/styles/preview.css` 的 `.markdown-body .mermaid-wrapper` 單一處集中將 `--pele-*` 對接至 `--doc-*` token（深色極性主題 `default` dark 與 `night` 以 `--doc-surface-elevated` 與 `color-mix` 承載節點與叢集層次），鎖定 `--pele-font` / `--pele-font-mono` 為系統字體，`--pele-radius: min(var(--doc-mermaid-radius), 6px)`；分類色票 `--pele-series-1..8` 維持 Pele 內建預設。
  * 五套文件主題切換與 `Alt+T` 深淺切換皆僅換 CSS 變數並透過 `syncPeleThemeAttributes` 原地更新 `data-theme`，**零重渲染 Pele SVG**；`Alt+T` 在 `default` 主題下僅當預覽區確實存在 `data-renderer="mermaid-fallback"` 節點時，才呼叫 `rerenderMermaidFallbacks` 重繪 fallback 圖表。
* **官方 `mermaid` 按需 Fallback 備援 (Issue #23)**：
  * 僅於 Pele 拋出例外（包含 `unsupported-diagram` 如 `zenuml`、`json`、`yaml`，或 Mermaid 13 新語法造成之 `syntax`），或**標頭設定（YAML frontmatter / 前導 `%%{init}%%` 指令）明確啟用 `markdownAlwaysOn: true`**（Pele 對齊 Mermaid 12.1.0 尚未支援；僅掃描標頭避免內文字樣誤觸發）時，才動態呼叫 `import('mermaid')`（型別匯入限定於頂部 `import type`）以相同原始碼重試渲染一次，成功時標註 `data-renderer="mermaid-fallback"`，且嚴格對齊 `DESIGN.md` 深淺色 `themeVariables` 與 `print.css` `--mermaid-*` 列印覆寫變數。
  * 建置期於 `vite.config.ts` 的 `manualChunks` 將 `mermaid` / `@mermaid-js/*` 拆分至 `mermaid-fallback-core`、`mermaid-fallback-<diagram>` 與 `mermaid-fallback-ascii`；Workbox 透過 `globIgnores: ['**/mermaid-fallback-*.js']` 排除於安裝期預快取外，並以 `CacheFirst` 的 `runtimeCaching`（`mermaid-fallback-chunks`）快取曾載入過之 Fallback Chunks。
  * 若離線動態匯入失敗，會重置 `mermaidFallbackPromise = null` 以便恢復連線後重試。
* **`PeleError` 精準錯誤邊界**：
  * 若 Pele 與官方 `mermaid` 雙邊皆失敗（或離線無法載入 Fallback），自動呼叫 `cleanupFallbackTempNodes` 清除殘留暫態節點，並以原始 `peleErr` 顯示 `Mermaid 圖表解析失敗 ([<code?>] <訊息首行> [行 X, 欄 Y])` 微型提示框，不污染全域 DOM 且不中斷其餘圖表渲染。

### 3. Markdown AST 擴充、KaTeX 動態渲染與 DOMPurify 消毒 (`src/renderer/markdown.ts`, `src/renderer/katex.ts`)
* **`mathPlugin`（自訂 LaTeX 數學公式 AST 外掛）**：
  * Inline 規則精準辨識 `$formula$`，嚴格檢查開啟 `$` 後不可為空白或數字、閉合 `$` 前不可為空白且後不可緊接數字，徹底防禦 `$20 and $30` 等貨幣金額誤判；同時優先支援 GitHub 風格反引號定界行內公式（`` $`formula`$ `` 與多反引號 `` $``formula``$ ``），精準剝除定界反引號，且若首個同長度閉合反引號後未緊接 `$`（如 `` $`100` 元 ``）則立即退出交回原生 `backticks` 規則（Issue #22）。
  * Block 規則辨識單行 `$$...$$` 與跨行 `$$...$$` 展示區塊，並透過 `fence` 規則攔截大小寫不敏感之圍欄式 ```` ```math ```` / `~~~math` 區塊（Issue #21，共用 `renderMathBlockHtml`，不誤攔截 `latex` / `tex`），轉譯為帶有 `data-math` 屬性之預留節點，交由 `src/renderer/katex.ts` 以 `import('katex')` 非同步渲染；內部採用 512 筆上限之純記憶體 LRU `Map` 快取（鍵值區分 `inline:` 與 `block:`，嚴格符合 Zero-Persistence）並於載入失敗時清除 Promise 以便重試；獨立 HTML 匯出之 jsDelivr KaTeX CSS CDN 版號固定對齊 `package.json` 之 `dependencies.katex`（`0.19.1`），並由 `html-exporter.test.ts` 契約測試防漂移。
* **`gfmAlertsPlugin`（自訂 GitHub 風格提示框 AST 外掛）**：
  * 於 `markdown-it` Core 階段掃描 `blockquote_open` Token，辨識首段開頭之 `[!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]`，注入對應 `.markdown-alert-*` 類別與 Lucide SVG 圖示，完整支援內部巢狀清單、表格與程式碼區塊。
* **`gfmTasklistsPlugin`（自訂待辦核取方塊外掛）**：
  * 將清單項開頭之 `[ ] `、`[x] `、`[X] ` 轉為 `<input class="task-list-item-checkbox" type="checkbox" disabled>`。
* **`typographyPlugin`（數值與單位不換行外掛，`typography_nbsp`）**：
  * 掛載於 Core 規則 `inline` 階段後方，僅掃描 `inline` Token 之純 `text` 子節點，將「數值 + 單一半形空格（`\x20`）+ 常見中／英文或符號單位」（涵蓋儲存傳輸、時間頻率、CSS 單位、溫度度量與中文量詞）替換為 `\u00A0`（不換行空格）。
  * 嚴格跳過 `code_inline`、`math_inline`、`html_inline`、`fence`、連結 `href`、自動連結與原始行內 HTML `<code>` / `<kbd>` / `<samp>` / `<pre>` 區間，並透過 URL 優先匹配與左側負向後行斷言防禦裸網址、型號代碼（如 `MP3 個別音軌`、`UTF-8 個字元`）與版號（如 `1.3.8 項`）誤判。
* **Highlight.js 按需懶載入與降級一致性 (`src/renderer/code-highlight.ts`)**：
  * `markdown.ts` 不再靜態匯入 `highlight.js/lib/common`，改提供 `registerMarkdownHighlighter(instance)` 掛鉤；`vite.config.ts` 將 `highlight.js` 與 `code-highlight.ts` 獨立分包為 `highlight-*.js`，使核心 `markdown-*.js` 縮減約 54%。
  * 尚未載入前，有語言標籤之程式碼區塊輸出 `<pre class="hljs"><code class="language-..." data-hljs-lang="...">`，版面、等寬字體與純文字複製行為與上色版完全一致（僅差色彩）；`code-highlight.ts` 載入完成後同步註冊實例供後續編輯零閃爍上色，並立即原地補上當前預覽色彩。
  * 未知語言於載入後一律移除 `data-hljs-lang` 並維持純文字、不拋例外且不重複觸發載入；離線載入失敗會立即清除 `highlighterPromise` 以便連線恢復後重試。
* **DOMPurify 白名單防護**：
  * 啟用 `svg: true, svgFilters: true, html: true`，並明確允許 MathML 標籤與 `data-raw`、`data-math`、`data-hljs-lang`、`data-display`、`data-theme`、`tabindex`、`role`、`aria-label` 等自訂與無障礙屬性。
* **現代排版版心、中英自動留白與無障礙 `.table-wrapper`（`markdown.ts`, `tokens.css`, `preview.css`, `html-exporter.ts`, `png-exporter.ts`, `print.css`）**：
  * `md.renderer.rules.table_open` / `table_close` 將 GFM 表格封裝於 `<div class="table-wrapper" tabindex="0" role="region" aria-label="資料表格">`，內層維持原生 `display: table; inline-size: 100%` 與 `font-variant-numeric: tabular-nums`。
  * 透過 `@property --prose-measure` 於 `.markdown-body` 以各模式正文字號計算 `40ic` 向下繼承，搭配 `--breakout-measure` 統一驅動三種閱讀模式：`auto`（`14.5px`、`40ic = 580px` 純文字置中＋`960px` 寬元素破格）、`tablet`（`834px` / 內寬 `778px`、`14px`、`40ic = 560px` 純文字置中＋`100% = 778px` 破格）與 `mobile`（`412px` / 內寬 `380px`、`13px`、`min(100%, 40ic) = 380px` 貼合並縮小 `h2`–`h4` 親密性段距）；列印模式則重設為 `100%`。
  * 移除 `h2` 分隔底線，改採親密性段距（桌面與平板 `h2` `2.2em/0.5em`、`h3` `1.8em/0.4em`、`h4` `1.5em/0.35em`；手機 `1.9em/0.45em`、`1.6em/0.35em`、`1.35em/0.3em`），`p`、`li`、`blockquote` 啟用 `text-wrap: pretty`；全文啟用 `text-autospace: normal; text-spacing-trim: normal;`，並於 `pre`、`code`、`kbd`、`samp`、`.katex*`、`.mermaid-wrapper` 重設為 `no-autospace` 與 `space-all`。
  * `index.html` 直接以 `<link rel="stylesheet">` 載入可變字體 `Inter:wght@300..700`（`display=swap`），淺色模式維持正文字重 `400`，深色模式（`html.dark`）微調細至 `380` 以抵銷黑底白字視覺溢光感，列印回復 `400`。
  * 移除 `th, td` 上會切碎數字與短詞的 `overflow-wrap: anywhere`；表頭 `th` 與表格內行內 `code` 維持 `white-space: nowrap`，空間不足時於 `.table-wrapper` 啟用水平捲動與 `overscroll-behavior-x: contain`。
  * 深淺雙主題表格色彩統一由 `tokens.css` 的 `--table-bg`、`--table-header-bg`、`--table-row-stripe`、`--table-row-hover` 驅動，並同步對齊 `html-exporter.ts`、`png-exporter.ts`（桌面寬版重置 `.table-wrapper` 防雙重邊框，`tablet`/`mobile` 維持防截斷換行）與 `print.css`（列印取消溢出隱藏並允許換行防裁切）。

### 4. AI / Gemini Markdown 智慧修復引擎 (`src/utils/formatter.ts`)
`fixMarkdownFormatting(rawText)` 依序執行以下 **12 個嚴格有序的處理階段**（修改時切勿隨意調動順序，且必須維持**嚴格冪等性 Idempotency**）：
1. **換行標準化**：將 `\r\n` 與 `\r` 統一轉為 `\n`。
2. **隱形字元與非標準空格清理**：清除零寬字元（`[\u200B\u200C\u200D\uFEFF\u2060]`），並將 NBSP（`[\u00A0\u202F]`）轉為標準半形空格 `' '`。
3. **Gemini 雙重超連結收斂 (`fixGeminiDoubleLinks`)**：
   * 遮罩多行與行內程式碼後，將 `[[文字](URL1)](URL2)` 收斂為 `[文字](URL1)`（支援相同 URL 及外層 Google Redirect 包裝，優先保留內層真實目標網址）。
4. **LaTeX 數學與比較符號校正 (`fixMathSymbols`)**：
   * 遮罩程式碼後，將獨立符號（`$\le$`、`$\ge$`、`$\neq$`、`$\approx$`、`$\pm$`、`$\times$`、`$\div$`、`$\degree$`、`$\sim$`、`$\infty$`）、行內公式內部運算子（`$x \le y$` ➔ `$x ≤ y$`）及獨立巨集（`\le 35` ➔ `≤ 35`）轉為標準 Unicode 符號（`≤`、`≥`、`≠`、`≈`、`±`、`×`、`÷`、`°`、`~`、`∞`）。
5. **行內黏合清單拆分 (`fixInlinedLists`)**：
   * 跳過表格行與標題行，偵測句尾標點（`。！？.!?`）、粗體閉合（`**`）或冒號（`:：`）後緊接空白與清單標記（`* **`、`- **`、`1. **`、`- [ ]`）之單行黏合情境，自動插入 `\n` 拆分。
6. **粗體行內程式碼邊界錯位修復 (`fixMisplacedBoldInlineCode`, Issue #20)**：
   * 修復自 Gemini 複製時外層粗體星號錯置於行內反引號（`` `...` ``）內側之缺陷（如 `` **絕對不要點選 `Wipe data/factory reset**` `` ➔ `` **絕對不要點選 `Wipe data/factory reset`** ``，以及 `` `**Wipe data/factory reset` 絕對不要點選** `` ➔ `` **`Wipe data/factory reset` 絕對不要點選** ``）。
   * 透過外層星號堆疊配對確認存在未閉合之外層粗體後才搬移，確保已成對外層粗體內部的合法程式碼（如 `` `char**` ``、`` `src/**` ``、`` `**kwargs` ``、`` `void **` ``、`` `**粗體**` ``）零誤傷；置於 `fixMisplacedBoldLinks` 與 `fixOrphanedNestedIndentation` 之前以支援超連結內嵌行內程式碼與純粗體父清單推導。
7. **粗體超連結邊界錯位修復 (`fixMisplacedBoldLinks`, Issue #18)**：
   * 修復自 Gemini 複製時外層粗體星號錯置於超連結方括號內側之缺陷（如 `**替代 [Google Keep](URL1)：[Notesnook**](URL2)` ➔ `**替代 [Google Keep](URL1)：[Notesnook](URL2)**`，以及 `[**Google Keep](URL1) 替代方案**` ➔ `**[Google Keep](URL1) 替代方案**`）。
   * 必須注意：本階段必須在 `fixOrphanedNestedIndentation` 之前執行，因為修復粗體邊界後才能正確還原 `* **[標題](URL)**` 等純粗體父項特徵。
8. **遺失縮排之巢狀子清單推導 (`fixOrphanedNestedIndentation`, Issue #17)**：
   * 當父清單項以冒號（`:` 或 `：`）結尾，或整行內容為純粗體標題（`* **標題**`、`1. **標題**`，且下方緊鄰非純粗體子項）時，依 **CommonMark §5.2** 父項標記寬度動態計算子清單最小縮排空格數（`marker.length + effectivePostSpaces`）：無序父項（`* ` / `- ` / `+ `）補 `2` 格、單數有序父項（`1. ` / `1) `）補 `3` 格、雙位數有序父項（`10. `）補 `4` 格。
   * 內建 7 大防線：線性 `ActiveParentGroup` 狀態機維護連續子項目群組、遇新父項目重置同級、外層有序清單同級續號防護（無空行時 `1. -> 2.` 或無序子清單後出現有序標記不誤縮排）、平行純粗體清單不縮排、Lazy Continuation 非清單行與水平分隔線（`* * *`）中斷、表格與反引號／波浪號圍欄程式碼隔離、已達 `>= childIndent` 直接跳過之冪等守衛（並可自動補正 `1.` 下僅縮排 `2` 格之不足縮排）。
9. **粗體標記排版與 CommonMark Flanking 修復 (`fixBoldFormatting` / `fixBoldInLine`)**：
   * 先以 `maskFencedCodeBlocks` 保護多行圍欄程式碼區塊（避免誤改 Python `a ** 2` 等運算子），略過水平分隔線（`***`）並透過 `replaceInlineCodeSpansInLine` 遮罩行內程式碼；清除四星號空粗體（`****`）與內部全空白粗體（`** **`）。
   * 將粗體內側首尾空白移至粗體外側；於純英數技術名詞粗體與 CJK 中文字元交界處自動補齊半形空格。
   * **CommonMark §6.2 Flanking 合規性修補**：對齊 `markdown-it` 將 `\p{P}` 與 `\p{S}`（含反引號 `` ` ``、`+`、`$` 等符號）納入標點判定，並先還原行內程式碼佔位符；當粗體內容以標點／符號開頭且緊鄰前方的 CJK/英數字元，或以標點／符號結尾且緊鄰後方的 CJK/英數字元時，自動於外側補齊空格（如 `了 **「引號粗體」** 是`、`` 選擇 **`Apply`** 是 ``），解決 `markdown-it` 因不滿足 Left/Right-Flanking 條件而不渲染粗體的問題。
10. **Markdown 表格智慧修復 (`repairMarkdownTables` / `splitTableCells`)**：
    * 入口先透過 `maskFencedCodeBlocks` 遮罩多行圍欄程式碼區塊並於區塊邊界排除 `~~~` 與 `\x00FENCED_`；`splitTableCells` 改採 CommonMark §6.1 `replaceInlineCodeSpansInLine` 極大反引號匹配保護行內程式碼（避免 `` ` ``` ` `` 誤吞欄位管線 `|`）並僅遮罩奇數反斜線逸出管線 `\|`。
    * 剔除孤立管線行（如單獨一行的 `|`）；探查標頭與分隔線（`|---|---|`）欄位數，自動剔除表格內部夾雜的空行，將跨行斷裂的儲存格縫合回同一列，並為缺失首尾管線的資料行補齊 `| ` 與 ` |`。
11. **標題、清單與核取方塊空格校正（含 Issue #19 斜體防護）**：
    * 透過 `maskFencedCodeBlocks` 遮罩多行程式碼區塊後，將 `#標題` 修補為 `# 標題`；將 `1.項目` 修補為 `1. 項目`；將 `-[]`、`-[x]` 標準化為 `- [ ] `、`- [x] `。
    * **單星號斜體誤判防禦 (`isStartsWithItalicAsterisk`, Issue #19)**：當行首為 `*文字` 時，先透過 `replaceInlineCodeSpansInLine` 遮罩行內程式碼，再檢查該行首單星號是否與同行後續的奇數星號構成合法 CommonMark 閉合斜體（如 `*斜體標題*：說明`）。若是合法斜體則原樣保留，絕不可誤插空格拆成無序清單 `* 斜體標題*：說明`。
12. **未閉合程式碼區塊補齊與連續空行壓縮**：
    * 透過 `maskFencedCodeBlocks(text).unclosedFence` 依 CommonMark §4.5 判定文末是否存在未閉合圍欄，若存在則自動補齊對應字元與長度之閉合標記（如 ```` ``` ````、`~~~` 或 ```` ```` ````）；最後將 3 個以上連續換行（`\n{3,}`）壓縮為標準雙換行（`\n\n`）。

### 5. 版面狀態機、雙欄拖曳與雙向捲動同步 (`src/layout/`)
* **三態版面與閱讀模式狀態機 (`src/layout/switcher.ts`)**：
  * 管理 `editor`（純編輯）、`split`（雙欄對照）、`preview`（純瀏覽）三態，同步更新 `#app` 與 `#app-workspace` 的 `data-layout` 屬性及頂部 Segmented 滑塊位置。
  * 管理純瀏覽模式下的三種閱讀寬度（`ReadingMode`）：`auto`（自適應 `100%` 全寬）、`tablet`（平板直式 `834px`）、`mobile`（手機直式 `412px`），寫入 `data-reading-mode` 屬性並支援 `Alt+M` 循環切換。
  * 管理專注全螢幕閱讀模式（`zen-mode` class）：隱藏頂部工具列並顯示右下角 `#zen-floating-pill` 懸浮膠囊。
* **雙向捲動同步互斥鎖 (`src/layout/sync-scroll.ts`)**：
  * 依據 `scrollTop / (scrollHeight - clientHeight)` 等比同步左右捲動位置，透過 `isEditorScrolling` 與 `isPreviewScrolling` 互斥鎖搭配 `requestAnimationFrame` 防止雙向事件無窮迴圈震顫。

### 6. 四合一無損匯出器與離屏沙盒架構 (`src/exporter/`)
* **`md-exporter.ts`**：建立 `text/markdown;charset=utf-8` Blob 下載並立即呼叫 `URL.revokeObjectURL`。
* **`html-exporter.ts`**：封裝獨立自給 HTML5 文件，完整內嵌深淺色變數（含 `--pele-*` 與 `--mermaid-*` 圖表變數）、排版 CSS、KaTeX 與已渲染之 Pele / Mermaid SVG。
* **`pdf-exporter.ts`**：呼叫 `window.print()`，由 `src/styles/print.css` 的 `@media print` 規則強制轉換為白底黑字高對比排版，並對 `pre`、`table`、`.mermaid-diagram`、`.markdown-alert` 套用 `break-inside: avoid`。
* **`png-exporter.ts`**：
  * 依需求動態載入 `html-to-image`（`await import('html-to-image')`）。
  * 建立離屏沙盒容器（Offscreen Sandbox），深層複製 `#preview-content` 節點，強制移除內部元素的 `overflow` 與 `max-height` 限制以確保寬表格與大型圖表完整展開不裁切。
  * 支援三種寬度規格：`mobile` (`412px`)、`tablet` (`834px`)、`auto`（自適應當前預覽寬度），以 `pixelRatio: 3` 輸出 3x Retina PNG，檔名格式為 `<Title>-YYYYMMDD-HHmmss.png`。

---

### 7. 資料驅動「文件主題」單一來源架構 (`src/themes/`, `src/styles/themes/`, `vite.config.ts`)
* **冷啟動零字型下載**：移除 `index.html` 的 `Inter` / `JetBrains Mono` Google Fonts 預載；全站預設 `--font-sans` / `--font-mono` 與 `codemirror.ts` 改用系統字體堆疊。
* **單一來源樣式收斂**：
  * `vite.config.ts` 之 `inlineCssPlugin` 於建置期將 `preview.css` 與 `print.css` 自綜合 CSS 分離，分別壓縮並內嵌為 `<style id="doc-base-css">` 與 `<style id="doc-print-css">`，並自動斷言兩者存在且 `index.html` 無外部 Google Fonts 預載。**限制**：`preview.css` 與 `print.css` 由建置外掛直接讀檔壓縮（LightningCSS 嚴格模式，停用 `errorRecovery`），不經 Vite CSS 管線，故兩檔不得使用 `@import` 或 `url()` 資產參照。
  * `src/themes/base-css.ts` 直接從 `#doc-base-css` 與 `#doc-print-css`（開發模式則讀取 `data-vite-dev-id`）取得同一份樣式供應 `html-exporter.ts`（失敗立即拋錯，絕不產出無樣式檔案）；`png-exporter.ts` 直接掛載 `data-doc-theme` 與 `data-reading-mode` 繼承 `preview.css` 共用規則。
  * 新增主題僅需新增 `src/styles/themes/<id>.css` 與一筆 `DOC_THEMES` 註冊資料，不需改動預覽、HTML、PNG 與列印程式碼。
* **閱讀字級與版心規格**：
  | 主題 ID | `auto` 內文 | `tablet` (834px) | `mobile` (412px) | 行高 (`mobile`) | 版心 | 字型下載 |
  | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
  | `default` | `14.5px` | `14px` | `13px` | `1.75` (`1.6`) | `40ic` | 否 |
  | `muji` | `16px` | `15.5px` | `14.5px` | `1.82` (`1.75`) | `40ic` | 是 |
  | `editorial` | `17px` | `16px` | `15px` | `1.92` (`1.8`) | `38ic` | 是 |
  | `technical` | `15px` | `14px` | `13.5px` | `1.65` (`1.6`) | `40ic` | 否 |
  | `night` | `16px` | `15px` | `14.5px` | `1.82` (`1.75`) | `40ic` | 是 |
* **圖表字體鎖定與零重繪換色**：Pele 與官方 Mermaid 13 fallback 全主題固定使用系統字體堆疊（`--pele-font` / `--pele-font-mono` / `--mermaid-fontFamily`），僅透過 CSS 變數切換顏色；`print.css` 僅覆寫顏色 token（含圖表與高亮），保留主題字體、相對比例與橫線表格／不裝箱引用結構。
* **按需載入、PWA 快取與離線降級**：
  * `doc-theme-*.js` 排除於 Workbox Precache，改採 `CacheFirst` 執行期快取（`doc-theme-chunks`，`statuses: [200]`）。
  * `google-fonts-stylesheets`（`maxEntries: 20`）與 `google-fonts-webfonts`（`maxEntries: 800`，實測全主題唯一 WOFF2 切片 236 筆）均設 `statuses: [200]` 與 `purgeOnQuotaError: true`；`<link>` 設 `crossorigin="anonymous"`，失敗／逾時即移除並清快取以便連線後重試。
  * `aria-busy` 於主題 CSS Chunk 套用完成即結束，不等字型；透過不可變 `ActiveThemeSnapshot` 與 `awaitActiveThemeSnapshot()` 防止匯出撕裂。
* **解耦與零持久化**：`Alt+T` 僅切換介面與 `default` 主題；`Alt+S` 切換文件主題下拉選單開關（純編輯與專注模式、IME 組字中不觸發）；主題狀態僅存記憶體。

## 🎨 設計規範重點 (`DESIGN.md` Alignment)

所有 UI 元件與樣式調整必須嚴格遵循 [`DESIGN.md`](DESIGN.md) 與 [`src/styles/tokens.css`](src/styles/tokens.css)：
1. **色彩階梯 (Surface Ladder)**：
   * **Canvas**：`#010102` (Dark) / `#FFFFFF` (Light)
   * **Surface 1 (面板/卡片)**：`#0F1011` (Dark) / `#F5F6F7` (Light)
   * **Surface 2 (工具列/浮層)**：`#141516` (Dark) / `#EBECEE` (Light)
   * **Surface 3 (懸浮/下拉選單)**：`#18191A` (Dark) / `#E2E4E7` (Light)
   * **Surface 4 (深度抬升)**：`#191A1B` (Dark) / `#D9DCDF` (Light)
2. **細緻邊框 (Hairlines)**：預設 `#23252A` (Dark) / `#E5E7EB` (Light)；強調 `#34343A` (Dark) / `#D1D5DB` (Light)。
3. **品牌重點色 (Lavender Accent)**：Primary `#5E6AD2`；Hover `#828FFF` (Dark) / `#4F5AB8` (Light)；Active `#5E69D1`。
4. **圓角與字型**：按鈕 `8px` (`--radius-md`)、下拉選單與卡片 `12px` (`--radius-lg`)、膠囊標籤 `9999px` (`--radius-pill`)；介面與預設主題全面採用零下載系統字體堆疊（`system-ui` / `ui-monospace`），僅在切換需字型之文件主題時按需下載。

---

## 🤝 專案開發工作交接內容 (Development Handoff & Maintenance Playbook)

本節彙整專案目前的穩定狀態、歷次重大演進脈絡與標準作業程序（SOP），供接手開發之 AI Agent 快速進入狀況：

### 1. 目前專案狀態快照 (Current Project Snapshot)
* **當前穩定版本**：`v1.5.2`（定義於 `package.json`）。
* **單元測試覆蓋**：共 **11 個測試檔案**（`formatter.test.ts`、`markdown.test.ts`、`code-highlight.test.ts`、`mermaid.test.ts`、`katex.test.ts`、`html-exporter.test.ts`、`png-exporter.test.ts`、`switcher.test.ts`、`version.test.ts`、`manager.test.ts`、`build-guards.test.ts`），全數通過 Vitest 自動化驗證。
* **預設主題與介面狀態**：`index.html` 預設掛載 `class="light"`（淺色紙張主題）與 `data-layout="split"`（雙欄對照模式）。

### 2. 歷次重大架構演進與回歸防線交接 (Historical Context & Regression Guards)
1. **圖表引擎演進：`mermaid.js` → `Ondine` (`v1.3.0`) → `Pele` (`v1.5.2`, Issue #24)，保留官方 `mermaid` 懶載入 Fallback (Issue #23)**：
   * 早期版本直接依賴 `mermaid` 渲染所有圖表造成體積過大，曾於 `v1.3.0` 換為 `ondine` (`0.0.3`, Rust/WASM)，並於 Issue #23 引入官方 `mermaid` (`^13.0.0`) 作為動態 `import('mermaid')` 備援引擎。
   * **Issue #24 遷移至 Pele**：因 Ondine `all.wasm` 達 1,477,928 B（gzip 約 641 KB）且處於 `0.0.x` 階段，改以純 JS、零 runtime 相依之全包 `pele` (`1.13.0`，精確鎖定版本) 作為主力渲染器，並保留官方 `mermaid` 13 懶載入 fallback 支援 `zenuml` 與 Mermaid 13 新語法。
   * **回歸防線**：`src/renderer/mermaid.ts` 檔名維持不變；**嚴禁將 `pele` 或官方 `mermaid` 靜態匯入首屏 Bundle**、**嚴禁將 `pele-*.js` 或 `mermaid-fallback-*.js` 納入 Workbox 安裝期 Precache**、**嚴禁使用浮動版號鎖定 `pele`**，且一般圖表色彩須透過 `preview.css` 的單一來源 `--pele-*` → `--doc-*` 映射維護（深淺切換零重渲染）。
2. **AI 自動修正引擎 (`src/utils/formatter.ts`) 的邊界案例防線**：
   * **Issue #17（遺失縮排之巢狀子清單）**：支援「冒號結尾父項」與「純粗體標題父項 (`* **標題**`、`1. **標題**`)」兩種推導模式，但必須確保**平行純粗體清單**（如連續兩行 `* **項目 A**` 與 `* **項目 B**`）維持同級不縮排。**踩坑紀錄**：先前硬編碼 `'  '`（2 格）與 `existingIndent >= 2` 作為冪等門檻，導致有序父項（如 `1. **冷盤海鮮區**`）下方 `* ` 子項目僅補 2 格而違反 CommonMark §5.2（`2 < 3`），被 `markdown-it` 渲染為頂層實心圓點 `•` 而非巢狀空心圓點 `◦`，且 2 格半成品無法被補正。現已改為 `parseListLine` + `ActiveParentGroup` 動態計算 `requiredChildIndent`（無序 2 格、單數有序 3 格、雙位數有序 4 格）並加入外層有序續號防護。
   * **Issue #18（粗體包裹超連結之星號錯位）**：Gemini 複製含有超連結的粗體段落時，常把閉合 `**` 塞進最後一個超連結的方括號內（如 `[Notesnook**](url)`）。`fixMisplacedBoldLinks` 會根據前後未配對星號奇偶數精準將星號移出方括號外，且絕不誤動合法的內部粗體（如 `[**完整粗體**](url)`）。
   * **Issue #19（行首單星號斜體遭誤判為無序清單）**：修復 `-項目` 補空格時，若遇到 `*斜體*` 開頭之段落，必須透過 `isStartsWithItalicAsterisk` 檢查 CommonMark 閉合性，防止將斜體拆壞為清單。
   * **Issue #20（粗體包裹行內程式碼之星號錯位與反引號邊界渲染）**：Gemini 複製含有行內反引號程式碼（`` `...` ``）的粗體段落時，常把閉合或開啟 `**` 塞進反引號內側（如 `` **絕對不要點選 `Wipe data/factory reset**` ``）。`fixMisplacedBoldInlineCode` 會先透過堆疊配對確認行外確實存在未配對粗體標記後才將星號移出反引號外，絕不誤傷合法的 `` `char**` ``、`` `src/**` ``、`` `**kwargs` `` 與 `` `**粗體**` ``；同時 `fixBoldInLine` 將 `\p{S}`（含 `` ` ``）納入 CommonMark 標點判定以補齊 CJK 交界空格。
   * **多反引號行內程式碼與圍欄遮罩邊界防線（CommonMark §6.1 / §4.5）**：**踩坑紀錄**：舊版正則 `/(`+)([\s\S]*?)\1/g` 未驗證極大連續反引號邊界，當表格同一列出現兩個 `` ` ``` ` ``（如 `README.md`「標題、清單與待辦語法」列）時，會提前咬住第一個內層反引號並把剩餘 `` `` `` 跨欄匹配到下一個 `` ` ``` ` ``，連帶遮罩欄位管線 `|` 並導致 `repairMarkdownTables` 誤併下一列。現已統一收斂為 `scanInlineCodeSpansInLine`（O(N) 極大反引號線性掃描、區段外 `\` 逸出跳過、區段內反斜線純字面）、`maskFencedCodeBlocks`（行首圍欄狀態機、反引號資訊字串不含反引號、支援未閉合圍欄對應標記補齊）與 `maskCodeBlocksAndInlineCode`，並於 `splitTableCells` 以 `/(?<!\\)((?:\\\\)*)\\\|/g` 區分 `\|` 與 `\\|`。
   * **鐵律**：任何對 `formatter.ts` 的修改，都必須在 `src/utils/formatter.test.ts` 新增對應回歸測試，且必須同時驗證**單次修復正確性**與**二次執行冪等性（Idempotency）**。
3. **GitHub 風格數學公式擴充（Issue #21、Issue #22）**：
   * **Issue #21（圍欄式 ```` ```math ```` 區塊與長公式防截斷）**：`md.renderer.rules.fence` 僅攔截大小寫不敏感之 `math` 圍欄並共用 `renderMathBlockHtml`，保留 `latex` / `tex` 走 Highlight.js 高亮；`.katex-display-wrapper`（`preview.css` 與 `html-exporter.ts`）改以子節點 `.katex-math-block { margin: 0 auto; }` 取代 Flexbox `justify-content: center`，確保超寬公式可自左緣完整水平捲動不截斷。
   * **Issue #22（反引號定界行內公式 `` $`...`$ ``）**：`mathInline` 於 `$` 起始且緊接反引號時優先配對同長度閉合反引號與緊鄰之 `$`（剝除定界反引號後交由 KaTeX 渲染，避免 TeX 將 `` ` `` 轉為左單引號 `‘`）；未緊接 `$` 時立即退出，絕不誤傷貨幣符號加一般行內程式碼（如 `` $`100` 元 ``）。
4. **純瀏覽「閱讀模式」與「PNG 長圖匯出」1:1 視覺對齊**：
   * 純瀏覽模式下的「平板直式 (`834px`)」與「手機直式 (`412px`)」樣式直接共用 `src/styles/preview.css`（同時比對 `.preview-scroll-container[data-reading-mode]` 與 `.png-export-sandbox[data-reading-mode]`），`png-exporter.ts` 僅負責最小防截斷／防捲軸覆寫與 `waitForFontsWithTimeout`，不再重複維護獨立字級、色票或 `font-weight: 380`。
5. **跨部署 Service Worker 版本偏移與按需模組錯誤分類（Issue #25）**：
   * **踩坑紀錄**：`v1.5.1`（`d6d4ecb`）將 `png-exporter-*.js`、`html-to-image-*.js`、`pele-*.js`、`doc-theme-*.js`、`katex-*`、`highlight-*` 移出 Precache 後，若舊分頁在背景被新版 `autoUpdate` SW 接管且未重新整理，點擊匯出圖片或觸發其他懶載入模組會向伺服器請求已刪除之舊雜湊 Chunk（HTTP 404）；先前 `version.ts` 在首訪 `controller === null` 時亦會因 `clientsClaim()` 誤報「已更新至最新版本！」，且所有錯誤均籠統提示「請重試」。
   * **回歸防線**：`src/utils/version.ts` 採 `hasSeenController` 狀態機（首訪第一次 `controllerchange` 靜默記錄，後續接管才設 `appUpdatePending = true` 並提示手動重整）；`src/utils/lazy-notice.ts` 統一分類動態匯入例外，優先序為 **`runtime`（非動態匯入）→ `stale-version`（優先於 `offline`，因新版 Precache 已下載完成離線重整亦可套用）→ `offline` → `module-load`**，並同步套用至 `png-export`、`doc-theme`、`highlight`、`katex`、`pele` 與 `mermaid-fallback`（不更動任何模組重試邏輯，維持既有單次 Toast 節流）。**嚴禁為解決跨版偏移而引入自動 `location.reload()`，以免違反 Zero-Persistence 清空使用者編輯內容**。

### 3. 版本號升級標準作業程序 (Version Bump SOP)
本專案採用 **`package.json` 單一事實來源（Single Source of Truth）** 機制管理版本號：
1. 當完成功能開發或 Bug 修復並準備升級版本時，修改 `package.json` 中的 `"version"` 欄位（並同步更新 `package-lock.json` 的根版本號）。
2. `vite.config.ts` 會在開發與建置期自動讀取 `package.json` 的 `version`：
   * 透過 `define.__APP_VERSION__` 自動注入 `src/utils/version.ts`。
   * 透過 `inlineCssPlugin` 自動將 `index.html` 中的 `v%APP_VERSION%` 替換為實際版本號。
3. 若 [`README.md`](README.md) 頂部徽章或本文件快照有標示版本號，請一併同步更新。
4. 執行 `npm test` 與 `npm run build`，確認版本測試與生產環境打包全數通過。

---

## 📋 開發、測試與建置指令 (Development Commands)

```bash
# 1. 安裝相依套件（維持鎖定版本，禁止隨意執行未經審查之 lifecycle scripts）
npm install --ignore-scripts

# 2. 啟動本機開發伺服器 (Vite HMR)
npm run dev

# 3. 執行 Vitest 自動化單元測試（修改任何邏輯或測試後必跑）
npm test

# 4. 執行 TypeScript 嚴格型別檢查並編譯生產環境資源 (輸出至 dist/)
npm run build

# 5. 本機預覽編譯後的靜態檔案 (dist/)
npm run preview
```

---

## 🚫 AI Agent 開發約束與反模式 (Strict Constraints for LLMs)

1. **嚴禁引入持久化快取 (No Local Storage / Cookies / IndexedDB)**：
   * 本專案定位為嚴格無痕暫態工具，任何時候皆不得自動將使用者內容或介面狀態儲存至 `localStorage`、`sessionStorage`、`IndexedDB` 或 `Cookie`。
2. **保持相對路徑設定 (Relative Base URL)**：
   * [`vite.config.ts`](vite.config.ts) 必須持續維持 `base: './'`，確保部署於 GitHub Pages 任意子路徑時資源載入正確。
3. **保持 CSS 模組化匯入與 Vite 內嵌架構**：
   * 樣式表必須由 `src/main.ts` 集中引入，透過 `inlineCssPlugin` 內嵌至 HTML，禁止在 `index.html` 直接寫死未編譯的 `/src/styles/...` 標籤。
4. **排除除錯與測試素材**：
   * 本機測試素材、截圖與除錯目錄（如 `issue/`）必須維持在 `.gitignore` 中，嚴禁提交至 Git 儲存庫。
5. **維持 100% JSDoc 註解覆蓋率與無行內動態型別匯入**：
   * 新增或修改任何函式、介面或模組時，必須同步補齊詳盡之 JSDoc 繁體中文註解與型別標註；所有型別匯入一律置於檔案頂部（Top-level imports only）。
6. **Git Commit 訊息標準**：
   * 嚴格奉行 Linus Torvalds 祈使語態（Imperative Mood），主旨行不超過 50 字元，一律使用「正體中文」撰寫，段落分明並詳述變更核心與原因，且絕不使用任何 Emoji。

---

# Git Commit Timing & Execution Protocol

你在執行程式碼撰寫與修改時，必須嚴格遵守以下 Git Commit 時機與原則（注意：除非使用者明確要求 Commit，否則請先完成驗證並待命，或依使用者指示執行）：

## 1. 觸發 Commit 的時機（When to Commit）
當使用者要求提交，或處於授權自動提交之工作流時，必須在滿足以下任一「原子條件」且驗證通過時執行 Commit：
* **綠燈時刻（Task Completed & Verified）：** 完成單一函式、模組或功能改動，且已執行相關測試（Unit Tests / Build / Type Check）確認通過。
* **重構與格式化隔離（Style/Refactor Shift）：** 剛完成純程式碼重構、排版整理、重新命名或 Lint 修正時，必須立即獨立 Commit，絕不與業務邏輯修改混雜。
* **冒險前錨點（Pre-Exploration Checkpoint）：** 在準備進行高風險架構重構、大規模套件更換或嘗試不確定解法前，先將目前穩定的狀態 Commit 作為還原基準點。
* **缺陷根因修復（Bug Isolated & Fixed）：** 成功定位並修復單一 Bug、驗證有效後立即 Commit，不可夾帶任何「順手修改」的無關程式碼。
* **子任務切分點（Sub-task Boundary）：** 當使用者指派複合型任務時，每完成計畫中的一個子步驟並確認無誤，即刻獨立 Commit 一次。

## 2. 嚴禁 Commit 的情境（When NOT to Commit）
* **編譯失敗或測試未過：** 程式碼處於 Broken 狀態時絕不 Commit。
* **混雜多重意圖：** 單次改動涵蓋兩個以上不相關的檔案修改或意圖時，不可合併 Commit，必須拆分暫存（Staging）。
* **邏輯半成品：** 功能僅完成一半、尚未形成閉環邏輯時不可 Commit（除非使用者明確要求建立 WIP Checkpoint）。

## 3. 提交前檢查清單（Pre-Commit Checklist）
在執行 `git commit` 前，你必須於背景執行以下自我檢驗：
1. 執行 `git status` 與 `git diff`，確認 Staged 變更僅包含該任務的最小相關檔案。
2. 確認此 Commit 具備**可獨立編譯性**與**可安全回滾性（Revertible）**。
