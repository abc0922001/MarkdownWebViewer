/**
 * 建置期資產純淨度與 PWA Precache 防呆驗證純函式模組
 *
 * 零 Node / DOM 耦合，同時供應 `vite.config.ts` 建置外掛與 Vitest 單元測試共用，
 * 確保上游套件格式異動、重複登錄、懶載入資產外洩或超額檔案時建置直接失敗報錯。
 */

/** 必須精確保留 1 筆於 Precache 之核心靜態檔案清單 */
const REQUIRED_UNIQUE_STATIC_FILES = [
  'apple-touch-icon.png',
  'favicon.svg',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'robots.txt',
  'index.html',
  'manifest.webmanifest',
  'registerSW.js',
] as const;

/** 必須精確保留 1 筆於 Precache 之核心 JS Chunk 樣式清單 */
const REQUIRED_UNIQUE_CHUNK_PATTERNS: readonly RegExp[] = [
  /^assets\/index-[^/]+\.js$/,
  /^assets\/codemirror-bundle-[^/]+\.js$/,
  /^assets\/markdown-[^/]+\.js$/,
  /^assets\/html-exporter-[^/]+\.js$/,
];

/** 必須完全排除於安裝期 Precache 外之按需懶載入資產樣式清單 */
const FORBIDDEN_PRECACHE_PATTERNS: readonly RegExp[] = [
  /\.wasm$/i,
  /\.(?:woff|woff2|ttf)$/i,
  /^assets\/katex-/i,
  /^assets\/KaTeX_/i,
  /^assets\/mermaid-/i,
  /^assets\/pele-/i,
  /^assets\/highlight-/i,
  /^assets\/png-exporter-/i,
  /^assets\/html-to-image-/i,
  /^assets\/doc-theme-/i,
];

/** Precache 單一檔案預設大小硬上限（2 MiB） */
export const DEFAULT_MAX_PRECACHE_FILE_BYTES = 2 * 1024 * 1024;

/** PWA 建置產物驗證輸入參數介面 */
export interface ValidatePwaArtifactsInput {
  /** 產出之 `dist/sw.js` 完整文字內容 */
  swContent: string;
  /** `dist/` 目錄下所有檔案之相對路徑（以 `/` 分隔） */
  distRelativeFiles: string[];
  /** `dist/` 目錄下各相對路徑對應之位元組大小 */
  fileSizesByRelPath: Record<string, number>;
  /** 允許之單檔 Precache 大小上限（預設 2 MiB） */
  maxPrecacheFileBytes?: number;
}

/** PWA 建置產物驗證成功回傳之摘要結果 */
export interface ValidatePwaArtifactsResult {
  /** 驗證通過之 Precache URL 清單 */
  precacheUrls: string[];
  /** Precache 總位元組大小 */
  totalBytes: number;
}

/**
 * 嚴格剝除 `katex.min.css` 中現代瀏覽器不會使用之 `.woff` 與 `.ttf` fallback 字型來源，僅保留 `.woff2`。
 *
 * 採 Fail-Fast 設計：若上游 CSS 結構變更導致找不到 `@font-face`、任一規則缺少 `.woff2`、
 * 未發現可剝除之舊格式 fallback，或轉換後仍殘留 `.woff` / `.ttf` 參照，皆立即拋出例外中止建置。
 *
 * @param rawCss 原始 `katex.min.css` 內容字串
 * @returns 僅保留 `.woff2` 來源之 CSS 字串
 * @throws 當 `@font-face` 格式不符合預期或轉換後仍殘留舊字型參照時拋出錯誤
 */
export function stripKatexLegacyFontSources(rawCss: string): string {
  const fontFaceRegex = /@font-face\s*\{[^}]*\}/g;
  const matches = rawCss.match(fontFaceRegex);
  if (!matches || matches.length === 0) {
    throw new Error(
      '[katex-woff2-only] 找不到任何 @font-face 規則，上游 katex.min.css 結構可能已變更'
    );
  }

  let rewrittenCount = 0;
  const stripped = rawCss.replace(fontFaceRegex, (block) => {
    const woff2Match = block.match(/url\([^)]+\.woff2(?:\?[^)]*)?\)\s*format\(["']woff2["']\)/i);
    if (!woff2Match) {
      throw new Error(
        `[katex-woff2-only] 偵測到缺少 .woff2 來源之 @font-face 規則：${block.slice(0, 120)}`
      );
    }
    if (!/\.(?:woff|ttf)(?![0-9])/i.test(block)) {
      throw new Error(
        `[katex-woff2-only] @font-face 規則未含預期之 .woff/.ttf fallback，請確認上游格式變更：${block.slice(0, 120)}`
      );
    }
    const nextBlock = block.replace(/src\s*:\s*[^;}]+/i, `src:${woff2Match[0]}`);
    if (nextBlock === block) {
      throw new Error(
        `[katex-woff2-only] 無法重寫 @font-face 之 src 宣告：${block.slice(0, 120)}`
      );
    }
    rewrittenCount++;
    return nextBlock;
  });

  if (rewrittenCount !== matches.length) {
    throw new Error(
      `[katex-woff2-only] @font-face 重寫筆數不符（預期 ${matches.length}，實際 ${rewrittenCount}）`
    );
  }

  if (/\.(?:woff|ttf)(?![0-9])/i.test(stripped)) {
    throw new Error('[katex-woff2-only] 剝除後仍殘留 .woff 或 .ttf 字型參照，已中止建置');
  }

  return stripped;
}

/**
 * 驗證 `dist/sw.js` Precache 清單與 `dist/` 產物完整性，防止重複登錄、核心漏快取、懶載入外洩與舊字型殘留。
 *
 * @param input 建置產物內容、檔案清單與大小上限設定
 * @returns 驗證通過之 Precache URL 清單與總位元組數
 * @throws 違反任一完整性契約時拋出詳細錯誤訊息
 */
export function validatePwaBuildArtifacts(
  input: ValidatePwaArtifactsInput
): ValidatePwaArtifactsResult {
  const {
    swContent,
    distRelativeFiles,
    fileSizesByRelPath,
    maxPrecacheFileBytes = DEFAULT_MAX_PRECACHE_FILE_BYTES,
  } = input;

  const manifestMatch = swContent.match(/precacheAndRoute\(\[([\s\S]*?)\]/);
  if (!manifestMatch) {
    throw new Error('[pwa-verify] 在 dist/sw.js 中找不到 precacheAndRoute([...]) 清單');
  }

  const precacheUrls = Array.from(
    manifestMatch[1].matchAll(/url:\s*["']([^"']+)["']/g),
    (m) => m[1]
  );
  if (precacheUrls.length === 0) {
    throw new Error('[pwa-verify] Precache 清單為空');
  }

  // 1. 零重複 URL 檢查
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const url of precacheUrls) {
    if (seen.has(url)) {
      duplicates.add(url);
    }
    seen.add(url);
  }
  if (duplicates.size > 0) {
    throw new Error(
      `[pwa-verify] Precache 清單包含重複項目：${Array.from(duplicates).join(', ')}`
    );
  }

  // 2. 必備靜態檔與核心 Chunk 各精確保留 1 筆
  for (const requiredFile of REQUIRED_UNIQUE_STATIC_FILES) {
    const count = precacheUrls.filter((u) => u === requiredFile).length;
    if (count !== 1) {
      throw new Error(
        `[pwa-verify] 核心靜態檔 ${requiredFile} 應精確保留 1 筆於 Precache，實際為 ${count} 筆`
      );
    }
  }
  for (const pattern of REQUIRED_UNIQUE_CHUNK_PATTERNS) {
    const matched = precacheUrls.filter((u) => pattern.test(u));
    if (matched.length !== 1) {
      throw new Error(
        `[pwa-verify] 核心 Chunk ${pattern} 應精確保留 1 筆於 Precache，實際為 ${matched.length} 筆（${matched.join(', ')}）`
      );
    }
  }

  // 3. 排除懶載入資產零外洩
  const leakedAssets = precacheUrls.filter((url) =>
    FORBIDDEN_PRECACHE_PATTERNS.some((pattern) => pattern.test(url))
  );
  if (leakedAssets.length > 0) {
    throw new Error(
      `[pwa-verify] 以下按需懶載入資產不應進入 Precache：${leakedAssets.join(', ')}`
    );
  }

  // 4. 單檔大小上限與檔案存在性檢查
  let totalBytes = 0;
  for (const url of precacheUrls) {
    const size = fileSizesByRelPath[url];
    if (typeof size !== 'number') {
      throw new Error(`[pwa-verify] Precache 項目在 dist/ 中不存在：${url}`);
    }
    if (size > maxPrecacheFileBytes) {
      throw new Error(
        `[pwa-verify] Precache 檔案 ${url} 大小 (${size} B) 超過上限 (${maxPrecacheFileBytes} B)`
      );
    }
    totalBytes += size;
  }

  // 5. dist/ 產物字型純淨度檢查（零 .woff / .ttf，且保留 KaTeX .woff2）
  const legacyFonts = distRelativeFiles.filter((f) => /\.(?:woff|ttf)$/i.test(f));
  if (legacyFonts.length > 0) {
    throw new Error(
      `[pwa-verify] dist/ 仍殘留舊格式字型檔：${legacyFonts.join(', ')}`
    );
  }
  const katexWoff2Files = distRelativeFiles.filter((f) => /^assets\/KaTeX_.*\.woff2$/.test(f));
  if (katexWoff2Files.length === 0) {
    throw new Error('[pwa-verify] dist/assets/ 找不到任何 KaTeX_*.woff2 字型檔');
  }

  return { precacheUrls, totalBytes };
}
