import { describe, it, expect } from 'vitest';
import { renderMarkdownToHtml } from '../renderer/markdown';
import { SAMPLE_MARKDOWN } from './sample';
import {
  fixMarkdownFormatting,
  fixMathSymbols,
  fixBoldFormatting,
  fixGeminiDoubleLinks,
  fixMisplacedBoldInlineCode,
  fixMisplacedBoldLinks,
  fixInlinedLists,
  fixOrphanedNestedIndentation,
} from './formatter';

describe('Markdown Formatter 智慧修復引擎', () => {
  describe('fixMathSymbols() — LaTeX 數學與比較符號標準化', () => {
    it('應正確將獨立的 $ \\le $ 與 $ \\ge $ 等轉為標準 Unicode 符號', () => {
      const input = '數值 A $\\le$ 10 且 B $\\ge$ 20，兩者 $\\neq$ 30，誤差 $\\pm$ 0.5。';
      const output = fixMathSymbols(input);
      expect(output).toBe('數值 A ≤ 10 且 B ≥ 20，兩者 ≠ 30，誤差 ± 0.5。');
    });

    it('應支援行內公式內部的運算子符號轉換', () => {
      const input = '已知 $x \\le y$ 且 $a \\ge b$ 且 $c \\neq d$。';
      const output = fixMathSymbols(input);
      expect(output).toBe('已知 $x ≤ y$ 且 $a ≥ b$ 且 $c ≠ d$。');
    });

    it('應保護程式碼區塊不受 LaTeX 符號取代干擾', () => {
      const input = '```latex\n\\le \\ge \\neq\n```\n行內 `\\le` 不應被取代。';
      const output = fixMathSymbols(input);
      expect(output).toBe('```latex\n\\le \\ge \\neq\n```\n行內 `\\le` 不應被取代。');
    });
  });

  describe('fixBoldFormatting() — 粗體排版最佳化', () => {
    it('應消除粗體標籤內部多餘空格', () => {
      const input = '這是 ** 粗體文字 ** 範例。';
      const output = fixBoldFormatting(input);
      expect(output).toBe('這是 **粗體文字** 範例。');
    });

    it('應自動為純英數粗體與相鄰 CJK 中文字元補齊排版空格', () => {
      const input = '請安裝**Node.js**環境並執行**npm start**指令。';
      const output = fixBoldFormatting(input);
      expect(output).toBe('請安裝 **Node.js** 環境並執行 **npm start** 指令。');
    });

    it('應移除無效的空粗體標記', () => {
      const input = '無效標記 **** 以及 **   ** 應被清除。';
      const output = fixBoldFormatting(input);
      expect(output).toBe('無效標記  以及  應被清除。');
    });

    it('應修復 CJK 字元與引號/括號交界處之 CommonMark 粗體邊界空格（避免未渲染）', () => {
      const input = '採取了**「上午出門 ➔ 中午/下午回 Airbnb 避暑補眠 ➔ 傍晚/晚上再出門」**的防暑策略';
      const output = fixBoldFormatting(input);
      expect(output).toBe('採取了 **「上午出門 ➔ 中午/下午回 Airbnb 避暑補眠 ➔ 傍晚/晚上再出門」** 的防暑策略');
    });

    it('應修復粗體以標點符號（如括號）結尾且後續接 CJK 字元時的邊界空格', () => {
      const input = '安排整天待在**海遊館（Kaiyukan）**是極為聰明的決定！海遊館是大阪最頂級的** A+ 級全室內避暑與雨備景點**';
      const output = fixBoldFormatting(input);
      expect(output).toBe('安排整天待在**海遊館（Kaiyukan）** 是極為聰明的決定！海遊館是大阪最頂級的 **A+ 級全室內避暑與雨備景點**');
    });

    it('應修復粗體包裹行內反引號程式碼（`...`）且緊鄰 CJK 字元時之 CommonMark 邊界空格', () => {
      const input = '請務必只選擇**`Apply update from ADB`**，且**絕對不要點選 `Wipe data/factory reset`**是唯一重點。';
      const output = fixBoldFormatting(input);
      expect(output).toBe('請務必只選擇 **`Apply update from ADB`**，且**絕對不要點選 `Wipe data/factory reset`** 是唯一重點。');
    });
  });

  describe('fixGeminiDoubleLinks() — Gemini 雙重嵌套超連結清洗', () => {
    it('應將內外完全相同之雙重超連結收斂為單層標準超連結', () => {
      const input = '參考來源：[[教養專家帥林老師](https://www.cw.com.tw/article/5142757)](https://www.cw.com.tw/article/5142757)指出的生活細節。';
      const output = fixGeminiDoubleLinks(input);
      expect(output).toBe('參考來源：[教養專家帥林老師](https://www.cw.com.tw/article/5142757)指出的生活細節。');
    });

    it('應支援外層為 Google Redirect 跳轉包裝之情境，優先保留內層真實目標網址', () => {
      const input = '[[外部文件](https://example.com/target)](https://www.google.com/url?q=https://example.com/target)';
      const output = fixGeminiDoubleLinks(input);
      expect(output).toBe('[外部文件](https://example.com/target)');
    });

    it('應保護程式碼區塊不受雙重超連結清洗干擾', () => {
      const input = '```markdown\n[[保留](https://test.com)](https://test.com)\n```\n行內 `[[保留代碼](url)](url)` 不應被改動。';
      const output = fixGeminiDoubleLinks(input);
      expect(output).toBe('```markdown\n[[保留](https://test.com)](https://test.com)\n```\n行內 `[[保留代碼](url)](url)` 不應被改動。');
    });
  });

  describe('fixInlinedLists() — 行內黏合清單拆分', () => {
    it('應正確拆分單行內以句號、粗體或冒號串接之多個清單項目', () => {
      const input = '* **重點補充 (Key Highlights)**: * **心理安全感指標**：敢於胡鬧。 * **日常微小滿足**：能為下一餐期待。';
      const output = fixInlinedLists(input);
      expect(output).toBe('* **重點補充 (Key Highlights)**:\n* **心理安全感指標**：敢於胡鬧。\n* **日常微小滿足**：能為下一餐期待。');
    });

    it('應保護表格行與標題行不被行內拆分干擾', () => {
      const input = '| 欄位 1 | * **說明 A** * **說明 B** |';
      const output = fixInlinedLists(input);
      expect(output).toBe(input);
    });
  });

  describe('fixOrphanedNestedIndentation() — 遺失縮排之巢狀子清單修復 (Issue #17)', () => {
    it('應正確將父項目冒號下方之未縮排子項目補上 2 格空格縮排', () => {
      const input = `* **重點補充 (Key Highlights)**:
* **心理安全感指標**：敢於胡鬧與睡姿放鬆。
* **日常微小滿足**：能為下一餐期待。`;
      const { result, changed } = fixOrphanedNestedIndentation(input);
      expect(changed).toBe(true);
      expect(result).toBe(`* **重點補充 (Key Highlights)**:
  * **心理安全感指標**：敢於胡鬧與睡姿放鬆。
  * **日常微小滿足**：能為下一餐期待。`);
    });

    it('應維持連續多個子項目群組，不因子項目結尾有句號而提前退出', () => {
      const input = `* **父清單**:
* 子項目 1。
* 子項目 2。
* 子項目 3。`;
      const { result } = fixOrphanedNestedIndentation(input);
      expect(result).toBe(`* **父清單**:
  * 子項目 1。
  * 子項目 2。
  * 子項目 3。`);
    });

    it('遇到連續新一級父項目（以冒號結尾）應正確劃分群組，不將父項目誤縮排', () => {
      const input = `* **父項目 1**:
* **子項目 1-A**：內文 A。
* **子項目 1-B**：內文 B。
* **父項目 2**:
* **子項目 2-A**：內文 2A。
* **子項目 2-B**：內文 2B。`;
      const { result } = fixOrphanedNestedIndentation(input);
      expect(result).toBe(`* **父項目 1**:
  * **子項目 1-A**：內文 A。
  * **子項目 1-B**：內文 B。
* **父項目 2**:
  * **子項目 2-A**：內文 2A。
  * **子項目 2-B**：內文 2B。`);
    });

    it('應保護 Lazy Continuation 延遲接續行，段落行不追加縮排且正確中斷清單群組', () => {
      const input = `* **核心解答 (Direct Answer)**:
這是一段接續前項目的說明文字，不帶星號標記。
* **下一組獨立清單**:
* 正常子項目`;
      const { result } = fixOrphanedNestedIndentation(input);
      expect(result).toBe(`* **核心解答 (Direct Answer)**:
這是一段接續前項目的說明文字，不帶星號標記。
* **下一組獨立清單**:
  * 正常子項目`);
    });

    it('應具備嚴格冪等性，已縮排之項目直接略過', () => {
      const input = `* **父項目**:
  * **已縮排子項目 1**
  * **已縮排子項目 2**`;
      const { result, changed } = fixOrphanedNestedIndentation(input);
      expect(changed).toBe(false);
      expect(result).toBe(input);
    });

    it('應正確將整行純粗體之標題清單項目（無行尾冒號）下方之內容項目補上 2 格縮排 (Issue #17 comment)', () => {
      const input = `* **F.Bautista：控球拉上 160 產生立竿見影的「排毒效應」**
* **100% 邊際守成**：在洗點前的 16 場比賽中，他狂吞 4 次 BS。
* **OAVG 降至 .213 的物理真相**：控球升級至 160 後表現極佳。

* **K.Jansen：第 7 局停損機制全面復甦**
* 在新增的高達 27 場密集出賽中表現優秀。`;

      const { result, changed } = fixOrphanedNestedIndentation(input);
      expect(changed).toBe(true);
      expect(result).toBe(`* **F.Bautista：控球拉上 160 產生立竿見影的「排毒效應」**
  * **100% 邊際守成**：在洗點前的 16 場比賽中，他狂吞 4 次 BS。
  * **OAVG 降至 .213 的物理真相**：控球升級至 160 後表現極佳。

* **K.Jansen：第 7 局停損機制全面復甦**
  * 在新增的高達 27 場密集出賽中表現優秀。`);
    });

    it('連續出現純粗體清單項時應視為平行同級項目，不誤加縮排（如購物清單防護）', () => {
      const input = `* **蘋果**
* **香蕉**
* **橘子**`;
      const { result, changed } = fixOrphanedNestedIndentation(input);
      expect(changed).toBe(false);
      expect(result).toBe(input);
    });

    it('應依 CommonMark §5.2 修復有序父項目之子清單為 3 格縮排並正確渲染巢狀 HTML（使用者回報逐字稿）', () => {
      const rawInput = `### 二、必吃亮點與取餐動線建議

因晚餐時間較午餐短（110 分鐘），建議入場後直接鎖定高單價與在地特色區（菜色依季節微調，以現場為準）：

1. **冷盤海鮮區（先攻開胃）**
* 官方主打**招牌活力蝦**，另有當季螃蟹、生魚片、炙燒鮪魚等冷食海鮮。


2. **現煎鐵板與熱食區（主力回本）**
* **鐵板現煎區**：現煎美國肋眼牛排、羔羊排、海鮮等，熟度可依喜好客製。
* **主廚推薦熟食**：干邑丹麥豬里肌、爐烤德國鹹豬腳、老爺特製牛肉麵。


3. **宜蘭在地特色區（別處少見）**
* 善用蘭陽在地食材，推薦拿**溫泉蔬菜料理**、**櫻桃鴨創意料理**（如握壽司或香醋／紅酒櫻桃鴨）、傳統炸卜肉、一串心（膽肝、鴨賞）與三星蔥料理。


4. **甜點與飲品區（留胃收尾）**
* **甜點**：晚餐限定開放式冷藏櫃的**精品一口蛋糕**，以及評論常點名的隱藏版**溫泉蛋布丁**。
* **飲品**：必喝**氮氣咖啡**（有老饕分享搭配宜蘭本產蜂蜜風味更佳）與鮮果氣泡水。`;

      expect(rawInput.split('\n').length).toBe(20);
      expect(rawInput.length).toBe(450);

      const expected = `### 二、必吃亮點與取餐動線建議

因晚餐時間較午餐短（110 分鐘），建議入場後直接鎖定高單價與在地特色區（菜色依季節微調，以現場為準）：

1. **冷盤海鮮區（先攻開胃）**
   * 官方主打**招牌活力蝦**，另有當季螃蟹、生魚片、炙燒鮪魚等冷食海鮮。

2. **現煎鐵板與熱食區（主力回本）**
   * **鐵板現煎區**：現煎美國肋眼牛排、羔羊排、海鮮等，熟度可依喜好客製。
   * **主廚推薦熟食**：干邑丹麥豬里肌、爐烤德國鹹豬腳、老爺特製牛肉麵。

3. **宜蘭在地特色區（別處少見）**
   * 善用蘭陽在地食材，推薦拿**溫泉蔬菜料理**、**櫻桃鴨創意料理**（如握壽司或香醋／紅酒櫻桃鴨）、傳統炸卜肉、一串心（膽肝、鴨賞）與三星蔥料理。

4. **甜點與飲品區（留胃收尾）**
   * **甜點**：晚餐限定開放式冷藏櫃的**精品一口蛋糕**，以及評論常點名的隱藏版**溫泉蛋布丁**。
   * **飲品**：必喝**氮氣咖啡**（有老饕分享搭配宜蘭本產蜂蜜風味更佳）與鮮果氣泡水。`;

      const first = fixMarkdownFormatting(rawInput);
      expect(first.changed).toBe(true);
      expect(first.fixesSummary).toEqual(['修復遺失縮排之巢狀子清單', '壓縮過多的連續空白行']);
      expect(first.formatted).toBe(expected);
      expect(first.formatted.split('\n').length).toBe(17);
      expect(first.formatted.length).toBe(465);
      // 壓縮 3 個多餘空行 (-3) 並為 6 行子項目各補 3 格空格 (+18)，淨增 15 字元
      expect(first.formatted.length - rawInput.length).toBe(15);

      // 連續 5 次執行驗證嚴格冪等性
      let current = first.formatted;
      for (let i = 0; i < 5; i++) {
        const next = fixMarkdownFormatting(current);
        expect(next.changed).toBe(false);
        expect(next.formatted).toBe(expected);
        current = next.formatted;
      }

      // 驗證實際渲染結果為單一 <ol>，且 4 個頂層 <li> 各自內嵌 <ul><li>...</li></ul>
      const html = renderMarkdownToHtml(first.formatted);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const topOls = doc.body.querySelectorAll(':scope > ol');
      const topUls = doc.body.querySelectorAll(':scope > ul');
      expect(topOls.length).toBe(1);
      expect(topUls.length).toBe(0);
      const topLis = topOls[0].querySelectorAll(':scope > li');
      expect(topLis.length).toBe(4);
      const expectedSubCounts = [1, 2, 1, 2];
      topLis.forEach((li, idx) => {
        const nestedUls = li.querySelectorAll(':scope > ul');
        expect(nestedUls.length).toBe(1);
        expect(nestedUls[0].querySelectorAll(':scope > li').length).toBe(expectedSubCounts[idx]);
      });
    });

    it('應將有序父項目下方縮排不足（2 格）之子項目正規化補正為 3 格並維持冪等性', () => {
      const underIndented = `1. **冷盤海鮮區（先攻開胃）**
  * 官方主打**招牌活力蝦**。
2. **現煎鐵板與熱食區（主力回本）**
  * **鐵板現煎區**：牛排。
  * **主廚推薦熟食**：牛肉麵。`;

      const { result, changed } = fixOrphanedNestedIndentation(underIndented);
      expect(changed).toBe(true);
      expect(result).toBe(`1. **冷盤海鮮區（先攻開胃）**
   * 官方主打**招牌活力蝦**。
2. **現煎鐵板與熱食區（主力回本）**
   * **鐵板現煎區**：牛排。
   * **主廚推薦熟食**：牛肉麵。`);

      const second = fixOrphanedNestedIndentation(result);
      expect(second.changed).toBe(false);
      expect(second.result).toBe(result);
    });

    it('應依序號位數與括號標記動態補齊對應縮排空格（9.=3 格、10.=4 格、100.=5 格、1)=3 格）', () => {
      const input = `9. **第九區**
* 子項九。
10. **第十區**
* 子項十。
100. **第一百區**
* 子項一百。
1) **括號序號**
* 括號子項。`;

      const { result, changed } = fixOrphanedNestedIndentation(input);
      expect(changed).toBe(true);
      expect(result).toBe(`9. **第九區**
   * 子項九。
10. **第十區**
    * 子項十。
100. **第一百區**
     * 子項一百。
1) **括號序號**
   * 括號子項。`);

      const doubleDigitHtml = renderMarkdownToHtml(`10. **第十區**\n    * 子項十。`);
      const doc = new DOMParser().parseFromString(doubleDigitHtml, 'text/html');
      expect(doc.body.querySelectorAll(':scope > ol > li > ul > li').length).toBe(1);
      expect(doc.body.querySelectorAll(':scope > ul').length).toBe(0);
    });

    it('無空行間隔時應正確保護外層有序清單同級續號，同時支援以 1. 起始之有序子清單', () => {
      const mixedSibling = `1. **第一區**
* 子項 A
2. **第二區**：一般說明文字。`;
      const mixedRes = fixOrphanedNestedIndentation(mixedSibling);
      expect(mixedRes.changed).toBe(true);
      expect(mixedRes.result).toBe(`1. **第一區**
   * 子項 A
2. **第二區**：一般說明文字。`);

      const orderedSiblings = `1. **第一項**
2. 第二項一般說明。
3. 第三項一般說明。`;
      const siblingsRes = fixOrphanedNestedIndentation(orderedSiblings);
      expect(siblingsRes.changed).toBe(false);
      expect(siblingsRes.result).toBe(orderedSiblings);

      const orderedNested = `1. **第一階段**：
1. 子步驟一。
2. 子步驟二。`;
      const nestedRes = fixOrphanedNestedIndentation(orderedNested);
      expect(nestedRes.changed).toBe(true);
      expect(nestedRes.result).toBe(`1. **第一階段**：
   1. 子步驟一。
   2. 子步驟二。`);
    });

    it('應無損保留既有三層巢狀清單且不誤縮排水平分隔線 (* * *)', () => {
      const threeLevels = `1. **第一大項**：
   * **子分類 A**：
     * 細項 A-1`;
      const threeRes = fixOrphanedNestedIndentation(threeLevels);
      expect(threeRes.changed).toBe(false);
      expect(threeRes.result).toBe(threeLevels);

      const withHr = `* **父項目**：
* * *`;
      const hrRes = fixOrphanedNestedIndentation(withHr);
      expect(hrRes.changed).toBe(false);
      expect(hrRes.result).toBe(withHr);
    });
  });

  describe('fixMarkdownFormatting() — 全流程 9 大修復管線', () => {
    it('應正確修復斷裂或缺少管線符號之表格', () => {
      const brokenTable = `| 標題 1 | 標題 2 |
| --- | --- |
| 資料 1
| 資料 2 |`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(brokenTable);
      expect(changed).toBe(true);
      expect(formatted).toContain('| 標題 1 | 標題 2 |');
      expect(formatted).toContain('| --- | --- |');
      expect(formatted).toContain('| 資料 1 | 資料 2 |');
      expect(fixesSummary.some((s) => s.includes('表格'))).toBe(true);
    });

    it('應正確修復 Issue #8 之跨行斷裂含 <br> 標籤與空行之表格', () => {
      const brokenIssue8Table = `| 調校領域 | 核心技術與機制 | 實質效益與操作方式 | 潛在代價與排除解方 |
| --- | --- | --- | --- |
| **Android 背景節電**<br>

<br>([快取應用程式凍結](https://www.makeuseof.com/suspend-execution-for-cached-apps-fix-background-battery-drain/)) | 運用 Linux \`cgroup\` 機制，在 App 進入快取時直接暫停其 CPU 運算，而非完全強制關閉。 | 開發人員選項開啟 **Suspend execution for cached apps**。隔夜耗電可從 7–10% 驟降至 1–2%，喚醒時依舊能秒開。 | 部分 App 可能延遲推播。若有重要通訊軟體，至「應用程式資訊」將電池設為「不受限制」即可豁免。 |
| **本機 AI 空間釋放**<br>

<br>([AI 模型瘦身](https://www.makeuseof.com/iphone-users-discover-hack-to-save-21gb-of-storage-that-also-works-on-android/)) | 移除裝置端 AI 大型語言模型（如 Gemini Nano、Apple Intelligence）及其照片特徵快取。 | iOS 關閉「Apple Intelligence」；Android 至設定搜尋 **AICore** 點選「清除儲存空間」並停用，能立即釋出數 GB 至 21GB。 | 失去裝置端離線智慧功能（如離線摘要、本機照片語意搜尋、自動智慧回覆）。 |
| **失物記憶管理**<br>

<br>([Find Hub 記憶功能](https://www.makeuseof.com/android-find-hub-remembered-tab-no-tracker/)) | Android 16+ 結合 Gemini，由使用者口述位置建立純文字與照片索引，而非依賴藍牙防丟器。 | 對助理說「記住備用鑰匙在廚房抽屜」，資料即彙整於 Find Hub 的 **Remembered** 分頁，省去藍牙標籤電池維護成本。 | 不具備即時追蹤能力；若物品被他人挪動，系統無法感知變更。適合放護照、備用鑰匙等靜態物品。 |

顯示的樣子:
說明文字`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(brokenIssue8Table);
      expect(changed).toBe(true);
      expect(fixesSummary.some((s) => s.includes('表格'))).toBe(true);

      // 驗證第一列成功縫合儲存格，且包含完整的 4 個欄位，重複冗餘之 <br> 成功收斂為單一 <br>
      expect(formatted).toContain(
        '| **Android 背景節電**<br>([快取應用程式凍結](https://www.makeuseof.com/suspend-execution-for-cached-apps-fix-background-battery-drain/)) | 運用 Linux `cgroup` 機制，在 App 進入快取時直接暫停其 CPU 運算，而非完全強制關閉。 | 開發人員選項開啟 **Suspend execution for cached apps**。隔夜耗電可從 7–10% 驟降至 1–2%，喚醒時依舊能秒開。 | 部分 App 可能延遲推播。若有重要通訊軟體，至「應用程式資訊」將電池設為「不受限制」即可豁免。 |'
      );
      // 驗證第二列成功縫合
      expect(formatted).toContain(
        '| **本機 AI 空間釋放**<br>([AI 模型瘦身](https://www.makeuseof.com/iphone-users-discover-hack-to-save-21gb-of-storage-that-also-works-on-android/)) | 移除裝置端 AI 大型語言模型（如 Gemini Nano、Apple Intelligence）及其照片特徵快取。 | iOS 關閉「Apple Intelligence」；Android 至設定搜尋 **AICore** 點選「清除儲存空間」並停用，能立即釋出數 GB 至 21GB。 | 失去裝置端離線智慧功能（如離線摘要、本機照片語意搜尋、自動智慧回覆）。 |'
      );
      // 驗證第三列成功縫合
      expect(formatted).toContain(
        '| **失物記憶管理**<br>([Find Hub 記憶功能](https://www.makeuseof.com/android-find-hub-remembered-tab-no-tracker/)) | Android 16+ 結合 Gemini，由使用者口述位置建立純文字與照片索引，而非依賴藍牙防丟器。 | 對助理說「記住備用鑰匙在廚房抽屜」，資料即彙整於 Find Hub 的 **Remembered** 分頁，省去藍牙標籤電池維護成本。 | 不具備即時追蹤能力；若物品被他人挪動，系統無法感知變更。適合放護照、備用鑰匙等靜態物品。 |'
      );
      // 驗證表格後方文字未遭破壞
      expect(formatted).toContain('顯示的樣子:\n說明文字');
    });

    it('應正確修復 Issue #9 之多行儲存格包含空行與重複 <br> 之表格', () => {
      const input = `| 評估維度 | 核心統計項目 | 關鍵資料表現 | 教練戰術解讀 |
| --- | --- | --- | --- |
| **賽季基底** | 出賽 / 先發 / 打席 | 94 G / 68 GS / 274 PA | **.269 / .315 / .423（OPS .738, 8 HR, 36 RBI）**，作為內野中線（主守二壘、兼修三壘），產出優於聯盟平均（sOPS+ 105）。 |
| **左右打逆向現象** | 右打 vs. 右投 / 左投 | vs. 右投：**.288 / .342 / .468 (OPS .810, 6 HR)**<br>

<br>vs. 左投：**.246 / .281 / .368 (OPS .649, 2 HR)** | 出現罕見的**「反向排球效應（Reverse Splits）」**。對右投掌握度極高，但面對左投（特別是左先發 OPS 僅 .563）缺乏長打威脅。 |
| **殘酷得點圈與大心臟** | 壘上有人 / 得點圈 (RISP) / 兩出局得點圈 | RISP：**.317 / .400 / .413 (OPS .813)**<br>

<br>**2 outs, RISP：.406 / .472 / .531 (OPS 1.003)** | 高張力專注度驚人。兩出局得點圈敲出 13 安打、進帳 16 分打點；高槓桿情境（High Leverage）打擊率達 **.300 / OPS .846**。 |
| **球數狙擊力** | 球數領先 / 1-1 球數 / 兩好球 | 1-1 球數：**.577 BA / 1.000 SLG (3 HR)**<br>

<br>Batter Ahead：**.318 / .459 / .500 (OPS .959)**<br>

<br>Two Strikes：**.114 / .197 / .154 (64 SO)** | 鎖定好球帶核心攻擊效率極高；但在兩好球陷入被動後，缺乏破壞邊界球的能力，吞下全季 64 次三振。 |
| **擊球型態與落點** | 平飛球 / 飛球 / 滾地球 | 平飛球（Line Drives）：**.642 BA / .830 SLG**<br>

<br>飛球（Fly Balls）：**8 HR / .619 SLG**<br>

<br>拉打（Pulled）：**.531 BA / 1.469 OPS (3 HR)** | 平飛球轉換率優秀。打擊落點均勻（拉打 17 安、中路 35 安、推打 16 安），但面對滾地球投手打擊率僅 **.189 (OPS .587)**。 |`;

      const expected = `| 評估維度 | 核心統計項目 | 關鍵資料表現 | 教練戰術解讀 |
| --- | --- | --- | --- |
| **賽季基底** | 出賽 / 先發 / 打席 | 94 G / 68 GS / 274 PA | **.269 / .315 / .423（OPS .738, 8 HR, 36 RBI）**，作為內野中線（主守二壘、兼修三壘），產出優於聯盟平均（sOPS+ 105）。 |
| **左右打逆向現象** | 右打 vs. 右投 / 左投 | vs. 右投：**.288 / .342 / .468 (OPS .810, 6 HR)**<br>vs. 左投：**.246 / .281 / .368 (OPS .649, 2 HR)** | 出現罕見的 **「反向排球效應（Reverse Splits）」**。對右投掌握度極高，但面對左投（特別是左先發 OPS 僅 .563）缺乏長打威脅。 |
| **殘酷得點圈與大心臟** | 壘上有人 / 得點圈 (RISP) / 兩出局得點圈 | RISP：**.317 / .400 / .413 (OPS .813)**<br>**2 outs, RISP：.406 / .472 / .531 (OPS 1.003)** | 高張力專注度驚人。兩出局得點圈敲出 13 安打、進帳 16 分打點；高槓桿情境（High Leverage）打擊率達 **.300 / OPS .846**。 |
| **球數狙擊力** | 球數領先 / 1-1 球數 / 兩好球 | 1-1 球數：**.577 BA / 1.000 SLG (3 HR)**<br>Batter Ahead：**.318 / .459 / .500 (OPS .959)**<br>Two Strikes：**.114 / .197 / .154 (64 SO)** | 鎖定好球帶核心攻擊效率極高；但在兩好球陷入被動後，缺乏破壞邊界球的能力，吞下全季 64 次三振。 |
| **擊球型態與落點** | 平飛球 / 飛球 / 滾地球 | 平飛球（Line Drives）：**.642 BA / .830 SLG**<br>飛球（Fly Balls）：**8 HR / .619 SLG**<br>拉打（Pulled）：**.531 BA / 1.469 OPS (3 HR)** | 平飛球轉換率優秀。打擊落點均勻（拉打 17 安、中路 35 安、推打 16 安），但面對滾地球投手打擊率僅 **.189 (OPS .587)**。 |`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(fixesSummary.some((s) => s.includes('表格'))).toBe(true);
      expect(formatted).toBe(expected);
    });

    it('應正確隔離多個連續獨立表格，防止跨空行錯誤合併', () => {
      const twoTables = `| 表格 1 標題 A | 表格 1 標題 B |
| --- | --- |
| 1 | 2 |

| 表格 2 標題 X | 表格 2 標題 Y | 表格 2 標題 Z |
| --- | --- | --- |
| A | B | C |`;

      const { formatted } = fixMarkdownFormatting(twoTables);
      expect(formatted).toContain('| 表格 1 標題 A | 表格 1 標題 B |');
      expect(formatted).toContain('| 1 | 2 |');
      expect(formatted).toContain('| 表格 2 標題 X | 表格 2 標題 Y | 表格 2 標題 Z |');
      expect(formatted).toContain('| A | B | C |');
    });

    it('應支援無管線跨行儲存格之文字縫合', () => {
      const wrappedCellTable = `| 欄位 1 | 欄位 2 | 欄位 3 |
| --- | --- | --- |
| A | 資料 1
續接說明文字 | C |
| D | E | F |`;

      const { formatted } = fixMarkdownFormatting(wrappedCellTable);
      expect(formatted).toContain('| A | 資料 1 續接說明文字 | C |');
    });

    it('應正確收斂各種變體之 <br/>、<BR> 與多重冗餘換行', () => {
      const input = `| 項目 | 說明 |
| --- | --- |
| A | 第一行<BR />

<br/>第二行<br >第三行 |
| B | 測試<br><br><br>多重標籤 |`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toContain('| A | 第一行<br>第二行<br>第三行 |');
      expect(formatted).toContain('| B | 測試<br>多重標籤 |');
    });

    it('應支援行尾無管線之儲存格跨空行接續，且正確閉合該列而不與次列合併', () => {
      const input = `| A | B |
| --- | --- |
| 1 | 2<br>

<br>3
| 4 | 5 |`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toBe(`| A | B |
| --- | --- |
| 1 | 2<br>3 |
| 4 | 5 |`);
    });

    it('應支援表格最後一列儲存格跨行接續且文末無管線符號與後續資料行', () => {
      const input = `| 標題 A | 標題 B |
| --- | --- |
| 項目 1 | 內容 1<br>

<br>內容 2<br>

<br>內容 3

這是表格後方的獨立普通段落。`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toBe(`| 標題 A | 標題 B |
| --- | --- |
| 項目 1 | 內容 1<br>內容 2<br>內容 3 |

這是表格後方的獨立普通段落。`);
    });

    it('應支援多行純文字無管線跨行儲存格連續縫合', () => {
      const input = `| 欄位 A | 欄位 B |
| --- | --- |
| 1 | 第一行說明
第二行接續
第三行結尾 |
| 2 | 次列內容 |`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toContain('| 1 | 第一行說明第二行接續第三行結尾 |');
      expect(formatted).toContain('| 2 | 次列內容 |');
    });

    it('應自動清除儲存格首尾贅餘之 <br> 標籤', () => {
      const input = `| A | B |
| --- | --- |
| <br>頂部換行 | 底部換行<br> |
| <br><br>雙重頂部 | 正常內容 |`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toContain('| 頂部換行 | 底部換行 |');
      expect(formatted).toContain('| 雙重頂部 | 正常內容 |');
    });

    it('應支援儲存格內連續多行無管線文字跨空行縫合，且不誤吞表格後方段落', () => {
      const input = `| 標題 A | 標題 B |
| --- | --- |
| 項目 1 | 內容 1<br>

<br>內容 2<br>

<br>內容 3 |

這是表格後方的獨立普通段落。
這是第二行段落。`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toContain('| 項目 1 | 內容 1<br>內容 2<br>內容 3 |');
      expect(formatted).toContain('這是表格後方的獨立普通段落。\n這是第二行段落。');
    });

    it('應正確保護表格內反引號程式碼區塊中的管線字元與逸出管線', () => {
      const input = `| 指令 | 說明 |
| --- | --- |
| \`cat file | grep text\` | 管道管線過濾 |
| 包含 \\| 逸出符號 | 測試逸出 |`;

      const { formatted } = fixMarkdownFormatting(input);
      expect(formatted).toContain('| `cat file | grep text` | 管道管線過濾 |');
      expect(formatted).toContain('| 包含 \\| 逸出符號 | 測試逸出 |');
    });

    it('應標準化表格分隔線冒號對齊格式', () => {
      const tableWithSpacedAlign = `| 左 | 置中 | 右 |
| : - : | : - | - : |
| A | B | C |`;

      const { formatted } = fixMarkdownFormatting(tableWithSpacedAlign);
      expect(formatted).toContain('| :---: | :--- | ---: |');
    });

    it('應自動補齊標題語法缺失的空格', () => {
      const input = '#標題 1\n##標題 2';
      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(formatted).toBe('# 標題 1\n## 標題 2');
    });

    it('應自動補齊清單與核取方塊語法空格', () => {
      const input = '-項目 1\n*項目 2\n1.項目 3\n-[]待辦\n-[x]完成';
      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(formatted).toContain('- 項目 1');
      expect(formatted).toContain('* 項目 2');
      expect(formatted).toContain('1. 項目 3');
      expect(formatted).toContain('- [ ] 待辦');
      expect(formatted).toContain('- [x] 完成');
    });

    it('應於文末自動閉合未成對的程式碼區塊 (```)', () => {
      const input = '```typescript\nconst message = "Hello";';
      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(formatted.endsWith('```\n')).toBe(true);
    });

    it('應將超過 2 行之連續空行壓縮為標準雙換行', () => {
      const input = '段落 1\n\n\n\n\n段落 2';
      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(formatted).toBe('段落 1\n\n段落 2');
    });

    it('Issue #12 回歸測試：連續執行多次自動修正時應具備嚴格冪等性，空格不再遞增', () => {
      const input = `## ⚡ 核心功能亮點

- [x] **雙欄即時預覽**：左側 Markdown 編輯、右側 HTML/SVG 渲染，支援等比雙向捲動同步
- [x] **三態版面切換**：右上角一鍵切換「純編輯」、「純瀏覽」與「雙欄對照」
- [x] **Mermaid 圖表支援**：依需求非同步延遲載入，零初次載入負擔
- [x] **三合一多格式匯出**：一鍵匯出 \`.md\`、單一獨立 \`.html\`、高解析 \`.pdf\`
- [x] **無痕隱私保護**：純記憶體生命週期，關閉分頁或重新整理即徹底銷毀`;

      // 第 1 次修復
      const run1 = fixMarkdownFormatting(input);
      // 第 2 至 5 次連續修復
      let current = run1.formatted;
      for (let i = 2; i <= 5; i++) {
        const next = fixMarkdownFormatting(current);
        expect(next.changed).toBe(false);
        expect(next.formatted).toBe(run1.formatted);
        current = next.formatted;
      }

      // 確認第 1 行核取方塊後方緊接單一空格
      expect(run1.formatted).toContain('- [x] **雙欄即時預覽**：');
      // 確保未出現多重空格 "- [x]  **" 或 "- [x]   **"
      expect(run1.formatted).not.toMatch(/- \[x\] {2,}\*\*/);
    });

    it('應正確正規化任務核取方塊並保持縮排、大寫與邊界空白修剪', () => {
      const input = `-[]待辦事項
-[x]完成事項
- [X]大寫打勾項目
  * [ ] 縮排無序任務
  + [x] 加號標記任務
1.[] 有序任務清單
- [ ]
- [x]   `;

      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);

      expect(formatted).toContain('- [ ] 待辦事項');
      expect(formatted).toContain('- [x] 完成事項');
      expect(formatted).toContain('- [x] 大寫打勾項目');
      expect(formatted).toContain('  * [ ] 縮排無序任務');
      expect(formatted).toContain('  + [x] 加號標記任務');
      expect(formatted).toContain('1. [ ] 有序任務清單');
      expect(formatted).toContain('- [ ]\n- [x]');

      // 二次修復驗證冪等性
      const secondRun = fixMarkdownFormatting(formatted);
      expect(secondRun.changed).toBe(false);
      expect(secondRun.formatted).toBe(formatted);
    });

    it('應正確區分表格分隔線與水平分隔線 (---)，且連續修復保持穩定冪等', () => {
      const input = `## 表格與水平線

| 標題 A | 標題 B |
| :--- | ---: |
| 內容 1 | 內容 2 |

---

這是水平線下方的普通段落。`;

      const run1 = fixMarkdownFormatting(input);
      expect(run1.formatted).toContain('| 標題 A | 標題 B |');
      expect(run1.formatted).toContain('| :--- | ---: |');
      expect(run1.formatted).toContain('| 內容 1 | 內容 2 |');
      expect(run1.formatted).toContain('\n---\n');
      expect(run1.formatted).toContain('這是水平線下方的普通段落。');

      const run2 = fixMarkdownFormatting(run1.formatted);
      expect(run2.changed).toBe(false);
      expect(run2.formatted).toBe(run1.formatted);
    });

    it('應正確修復 Issue #17 之真實逐字稿（雙重超連結清洗與父項冒號後遺失縮排）', () => {
      const rawIssue17 = `* **核心解答 (Direct Answer)**:
[[教養專家帥林老師](https://www.cw.com.tw/article/5142757)](https://www.cw.com.tw/article/5142757)指出的 5 個生活細節為：**期待下一餐吃什麼**、**主動跟父母開玩笑／耍寶**、**不自覺地隨口哼歌**、**獨處做事時突然傻笑**，以及**睡姿毫無防備地亂七八糟**。
* **重點補充 (Key Highlights)**:
* **心理安全感指標**：敢於胡鬧與睡姿放鬆，象徵孩子在家庭環境中處於完全卸下防備的信任狀態。
* **日常微小滿足**：能為下一餐期待、沉浸於自我小天地（哼歌與傻笑），代表心理滿足且具備自我調節快樂的能力，無需依賴昂貴行程或刻意安排。`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(rawIssue17);
      expect(changed).toBe(true);
      expect(fixesSummary).toContain('修復雙重嵌套超連結');
      expect(fixesSummary).toContain('修復遺失縮排之巢狀子清單');

      // 驗證雙重超連結收斂為單層標準超連結
      expect(formatted).toContain('[教養專家帥林老師](https://www.cw.com.tw/article/5142757)');
      expect(formatted).not.toContain('[[教養專家');

      // 驗證 Lazy Continuation 內文保持原樣
      expect(formatted).toContain(
        '* **核心解答 (Direct Answer)**:\n[教養專家帥林老師](https://www.cw.com.tw/article/5142757)指出的 5 個生活細節為：'
      );

      // 驗證父項目結尾冒號後，兩個子項目成功縮排 2 格
      expect(formatted).toContain(
        '* **重點補充 (Key Highlights)**:\n  * **心理安全感指標**：敢於胡鬧與睡姿放鬆，象徵孩子在家庭環境中處於完全卸下防備的信任狀態。\n  * **日常微小滿足**：能為下一餐期待、沉浸於自我小天地（哼歌與傻笑），代表心理滿足且具備自我調節快樂的能力，無需依賴昂貴行程或刻意安排。'
      );

      // 連續 5 次修復驗證嚴格冪等性
      let current = formatted;
      for (let i = 0; i < 5; i++) {
        const next = fixMarkdownFormatting(current);
        expect(next.changed).toBe(false);
        expect(next.formatted).toBe(formatted);
        current = next.formatted;
      }
    });

    it('應正確處理 Windows CRLF (\\r\\n) 換行之清單與雙重超連結', () => {
      const crlfInput = '* **項目 (Item)**:\r\n* **子項目**：說明。\r\n[[連結](https://test.com)](https://test.com)';
      const { formatted, changed } = fixMarkdownFormatting(crlfInput);
      expect(changed).toBe(true);
      expect(formatted).toBe('* **項目 (Item)**:\n  * **子項目**：說明。\n[連結](https://test.com)');
    });

    it('應在長篇混合文檔（標題、表格、程式碼、斜體、乘號、既有清單）中精準修復 Issue #17 且其餘元素零副作用', () => {
      const complexDocument = `# 系統架構檢討報告

這是一段前言說明，內含乘法運算 3 * 5 = 15 與強調之 *斜體文字*。

| 評估模組 | 運算式 | 說明 |
| --- | --- | --- |
| 模組 A | x * y | 包含 * 星號的表格內容 |
| 模組 B | a * b | 另一個表格欄位 |

\`\`\`python
def calculate(a, b):
    # 程式碼中的星號與縮排絕不被破壞
    *rest, last = [1, 2, 3]
    return a * b
\`\`\`

## 既有正常排版的清單
- 正常項目 1
  - 正常子項目 1-1
- 正常項目 2

## Gemini 複製出來的區塊 (Issue #17)
* **核心解答 (Direct Answer)**:
[[教養專家帥林老師](https://www.cw.com.tw/article/5142757)](https://www.cw.com.tw/article/5142757)指出的 5 個生活細節為：**期待下一餐吃什麼**。
* **重點補充 (Key Highlights)**:
* **心理安全感指標**：敢於胡鬧與睡姿放鬆。
* **日常微小滿足**：能為下一餐期待。`;

      const { formatted, changed } = fixMarkdownFormatting(complexDocument);
      expect(changed).toBe(true);

      // 驗證標題原樣保留
      expect(formatted).toContain('# 系統架構檢討報告');
      expect(formatted).toContain('## 既有正常排版的清單');
      expect(formatted).toContain('## Gemini 複製出來的區塊 (Issue #17)');

      // 驗證乘號與斜體原樣保留
      expect(formatted).toContain('3 * 5 = 15');
      expect(formatted).toContain('*斜體文字*');

      // 驗證表格完整保留
      expect(formatted).toContain('| 模組 A | x * y | 包含 * 星號的表格內容 |');
      expect(formatted).toContain('| 模組 B | a * b | 另一個表格欄位 |');

      // 驗證程式碼區塊完整保留
      expect(formatted).toContain('    *rest, last = [1, 2, 3]\n    return a * b');

      // 驗證既有縮排清單完整保留且未被重複縮排
      expect(formatted).toContain('- 正常項目 1\n  - 正常子項目 1-1\n- 正常項目 2');

      // 驗證 Issue #17 區塊被精準修復
      expect(formatted).toContain('[教養專家帥林老師](https://www.cw.com.tw/article/5142757)');
      expect(formatted).toContain(
        '* **重點補充 (Key Highlights)**:\n  * **心理安全感指標**：敢於胡鬧與睡姿放鬆。\n  * **日常微小滿足**：能為下一餐期待。'
      );
    });

    it('應正確修復 Issue #17 留言實例（三大關鍵戰況深度調查剖析之純粗體父項清單）', () => {
      const input = `### 三大關鍵戰況深度調查剖析

* **F.Bautista：控球拉上 160 產生立竿見影的「排毒效應」**
* **100% 邊際守成**：在洗點前的 16 場比賽中，他狂吞 4 次 BS (自爆率高達 31.25%)；**洗點後的 8 場出賽，他以 100% 守成率連拿 8 次救援成功（累計達 20 SV），未曾失手任何一場**，邊際自爆率直接歸零。
* **OAVG 降至 .213 的物理真相**：控球升級至 160 後，邊角速球與指叉球的進壘精確度大幅提升。打者無法再輕易猜中紅中失投球，強勁擊球率驟降，將 OAVG 一路打壓至極其優異的 **.213**。
* **BB/9 自 9.82 降至 8.18 的數學解讀**：累計數據具有歷史重量，但在新增的 8 局投球中，這項指標能直接被拉低 1.64 個單位，意味著他**近期的邊際 BB/9 已經大幅腰斬至 5.0 左右**。隨著出賽局數持續擴大，前期的極端保送帳目將被快速稀釋，預計季末將自然回落至 3.5 以下正常區間。

* **K.Jansen：第 7 局停損機制全面復甦**
* 在新增的高達 27 場密集出賽中，Jansen 狂攬 **3 勝 0 敗、7 次中繼點**，僅出現 1 次 BS。
* 累計 WHIP 從 1.779 **大幅修正至 1.653**，破壞代價暴露率（CF%）自 13.56% 壓低至 **10.47%**。這證明只要給予「調度偏積極（刻度 4）」保護，他就能在第 7 局築起可靠的攔截網，前期累積的 6 敗純屬開季隨機震盪。

* **E.Gagne：跨越 65 場出賽的「絕對零度」**
* 累計出賽達到 65 場，**BS 數依然維持無懈可擊的「0」**，WHIP 紋絲不動鎖定在 **1.382**。
* 雖然在落後與延長賽苦戰中承擔了 3 敗，但他但在追擊組凍結比分的效能依然是全隊之冠，這套「控球 160 + 偏正面迎擊」的配置已證明是遊戲機制下的終端解。`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(fixesSummary).toContain('修復遺失縮排之巢狀子清單');

      // 驗證三個父項目維持第 1 層（不被縮排）
      expect(formatted).toContain('\n* **F.Bautista：控球拉上 160 產生立竿見影的「排毒效應」**\n');
      expect(formatted).toContain('\n* **K.Jansen：第 7 局停損機制全面復甦**\n');
      expect(formatted).toContain('\n* **E.Gagne：跨越 65 場出賽的「絕對零度」**\n');

      // 驗證子項目成功縮排 2 格
      expect(formatted).toContain('  * **100% 邊際守成**：在洗點前的 16 場比賽中');
      expect(formatted).toContain('  * **OAVG 降至 .213 的物理真相**：控球升級至 160 後');
      expect(formatted).toContain('  * **BB/9 自 9.82 降至 8.18 的數學解讀**：累計數據具有歷史重量');
      expect(formatted).toContain('  * 在新增的高達 27 場密集出賽中，Jansen 狂攬');
      expect(formatted).toContain('  * 累計 WHIP 從 1.779 **大幅修正至 1.653**');
      expect(formatted).toContain('  * 累計出賽達到 65 場，**BS 數依然維持無懈可擊的「0」**');
      expect(formatted).toContain('  * 雖然在落後與延長賽苦戰中承擔了 3 敗');

      // 驗證連續修復之嚴格冪等性
      const run2 = fixMarkdownFormatting(formatted);
      expect(run2.changed).toBe(false);
      expect(run2.formatted).toBe(formatted);
    });

    it('應正確修復 Issue #18 之真實逐字稿（含有超連結之粗體標記錯位與巢狀清單縮排連動）', () => {
      const rawIssue18 = `* **替代 [Google Keep](https://www.xda-developers.com/tag/google-keep/)：[Notesnook**](https://affine.pro/)
* **預設端到端加密**：免費版即支援端到端加密與單則筆記鎖定，適合存放敏感資訊。
* **更強大的編輯器**：支援 LaTeX 數學式、程式碼區塊、表格、Markdown 語法及筆記本/標籤多層分類，解決 Keep 筆記變長後的結構痛點。
* **唯一代價**：失去 Keep 隨手彩色便條紙的直覺視覺排列。


* **替代 [Obsidian](https://www.xda-developers.com/i-tried-dozens-of-personal-knowledge-management-apps-and-i-keep-coming-back-to-this-tool/)：[AFFiNE**](https://affine.pro/)
* **開箱即用完整度高**：內建資料庫（表格、日曆、看板視圖切換）與白板（Edgeless / 心智圖模式），無須像 Obsidian 依賴容易缺乏維護的第三方外掛。
* **自主託管支援**：支援 Docker 自架私有伺服器，但筆記儲存偏向資料庫結構，較不易直接被外部工具讀取純 Markdown。`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(rawIssue18);
      expect(changed).toBe(true);
      expect(fixesSummary).toContain('修正含有超連結之粗體標記錯位');
      expect(fixesSummary).toContain('修復遺失縮排之巢狀子清單');

      // 驗證粗體標記移出超連結外，恢復正常粗體與連結語法
      expect(formatted).toContain(
        '* **替代 [Google Keep](https://www.xda-developers.com/tag/google-keep/)：[Notesnook](https://affine.pro/)**\n'
      );
      expect(formatted).toContain(
        '* **替代 [Obsidian](https://www.xda-developers.com/i-tried-dozens-of-personal-knowledge-management-apps-and-i-keep-coming-back-to-this-tool/)：[AFFiNE](https://affine.pro/)**\n'
      );

      // 驗證修復粗體後，該行被識別為純粗體父清單，下方子項目自動縮排 2 格
      expect(formatted).toContain('  * **預設端到端加密**：免費版即支援端到端加密與單則筆記鎖定，適合存放敏感資訊。');
      expect(formatted).toContain('  * **更強大的編輯器**：支援 LaTeX 數學式');
      expect(formatted).toContain('  * **唯一代價**：失去 Keep 隨手彩色便條紙的直覺視覺排列。');
      expect(formatted).toContain('  * **開箱即用完整度高**：內建資料庫');
      expect(formatted).toContain('  * **自主託管支援**：支援 Docker 自架私有伺服器');

      // 驗證連續修復之嚴格冪等性
      const run2 = fixMarkdownFormatting(formatted);
      expect(run2.changed).toBe(false);
      expect(run2.formatted).toBe(formatted);
    });

    it('應正確保留 Issue #19 之行首斜體語法（*斜體*：），不誤判為漏空格之無序清單項目', () => {
      const rawIssue19 = `*大檔案與循序讀取表現*：

* 64 執行緒讀取 64 KiB 大 Folio（k MiB/s）：Huge tmpfs 由 96-100 飆升至 1370-1390（近 14 倍）；ext4 由 756-775 提升至 1355-1373。
* 256 MiB 檔案循序讀取：單執行緒效能落於基準線 ±1% 內，16 執行緒表現持平。
* 記憶體抖動負載：持續重覆發生 Page Fault 的工作負載會有約 4-6% 的輕微回退。`;

      const { formatted, changed } = fixMarkdownFormatting(rawIssue19);
      expect(changed).toBe(false);
      expect(formatted).toBe(rawIssue19);
      expect(formatted).not.toContain('* 大檔案與循序讀取表現*：');
    });

    it('應正確區分行首斜體各種變體與真正漏掉空格之 * 無序清單項目 (Issue #19 邊界測試)', () => {
      // 1. 各種斜體變體應原樣保留不被拆開
      const italicsInput = [
        '*整行純斜體*',
        '*重點一*：說明文字，以及 *重點二*。',
        '*斜體內部含 **粗體** 文字*：',
        '  *縮排斜體文字*：'
      ].join('\n\n');

      const italicsResult = fixMarkdownFormatting(italicsInput);
      expect(italicsResult.changed).toBe(false);
      expect(italicsResult.formatted).toBe(italicsInput);

      // 2. 真正漏掉空格之 * 清單項目應補齊空格
      const listInput = [
        '*項目 1',
        '*項目 1 *斜體補充*',
        '*項目 1 **粗體補充**'
      ].join('\n');

      const listResult = fixMarkdownFormatting(listInput);
      expect(listResult.changed).toBe(true);
      expect(listResult.formatted).toBe([
        '* 項目 1',
        '* 項目 1 *斜體補充*',
        '* 項目 1 **粗體補充**'
      ].join('\n'));
    });

    it('應正確修復 Issue #20 之真實逐字稿（含有行內程式碼之粗體標記錯位）並維持嚴格冪等性', () => {
      const rawIssue20 = `⚠️ **WARNING: 保護個人資料的唯一防呆重點**
進入手機的 Recovery 選單時，音量鍵操作請務必只選擇 **\`Apply update from ADB\`**，**絕對不要點選 \`Wipe data/factory reset**\` (這項才是清除資料)。另外請勿關閉電腦視窗或拔除傳輸線，即使進度卡在 \`47%\` 也是正常的系統寫入階段。`;

      const { formatted, changed, fixesSummary } = fixMarkdownFormatting(rawIssue20);
      expect(changed).toBe(true);
      expect(fixesSummary).toContain('修正含有行內程式碼之粗體標記錯位');
      expect(formatted).toBe(
        `⚠️ **WARNING: 保護個人資料的唯一防呆重點**
進入手機的 Recovery 選單時，音量鍵操作請務必只選擇 **\`Apply update from ADB\`**，**絕對不要點選 \`Wipe data/factory reset\`** (這項才是清除資料)。另外請勿關閉電腦視窗或拔除傳輸線，即使進度卡在 \`47%\` 也是正常的系統寫入階段。`
      );

      // 連續 5 次執行驗證嚴格冪等性
      let current = formatted;
      for (let i = 0; i < 5; i++) {
        const next = fixMarkdownFormatting(current);
        expect(next.changed).toBe(false);
        expect(next.formatted).toBe(formatted);
        current = next.formatted;
      }
    });
  });

  describe('fixMisplacedBoldLinks() — Gemini 含有超連結之粗體標記錯位修復 (Issue #18)', () => {
    it('應將超連結文字末尾未配對的 ** 移至超連結右括號外側', () => {
      const input = '* **替代 [Google Keep](https://www.xda-developers.com/tag/google-keep/)：[Notesnook**](https://affine.pro/)';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe(
        '* **替代 [Google Keep](https://www.xda-developers.com/tag/google-keep/)：[Notesnook](https://affine.pro/)**'
      );
    });

    it('應將超連結文字開頭未配對的 ** 移至超連結左方括號外側', () => {
      const input = '* [**Google Keep](https://www.xda-developers.com/tag/google-keep/) 替代方案**';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe('* **[Google Keep](https://www.xda-developers.com/tag/google-keep/) 替代方案**');
    });

    it('不應動到超連結內部本來就成對閉合的粗體（如 [**完整粗體**](url) 或 [文字 **局部粗體**](url)）', () => {
      const input = '請參考 [**官方文件**](https://example.com) 與 [前往 **下載頁面**](https://example.com/dl)。';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe(input);
    });

    it('當外層已有未閉合 ** 且超連結內部同時有成對粗體與末尾錯位 ** 時，仍應正確修復', () => {
      const input = '**前導文字 [**內部粗體** 與尾端**](https://example.com)';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe('**前導文字 [**內部粗體** 與尾端](https://example.com)**');
    });

    it('應保護程式碼區塊與行內程式碼中的錯位語法不被修改', () => {
      const input = '```markdown\n* **替代：[Notesnook**](https://affine.pro/)\n```\n行內 `**替代：[Notesnook**](url)` 不應被改動。';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe(input);
    });

    it('應支援網址本身含有括號（如 Wikipedia 連結）以及同行多組錯位粗體超連結之修復', () => {
      const input = '1. **工具 A：[Link1**](https://en.wikipedia.org/wiki/Markdown_(syntax)) 與 **工具 B：[Link2**](https://example.com)';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe(
        '1. **工具 A：[Link1](https://en.wikipedia.org/wiki/Markdown_(syntax))** 與 **工具 B：[Link2](https://example.com)**'
      );
    });

    it('應支援超連結文字內部含有單層方括號（如 [Notesnook [v2]**](url)）之錯位粗體修復', () => {
      const input = '* **替代方案：[Notesnook [v2]**](https://affine.pro/) 與 [**App [Beta]](https://example.com) 說明**';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe('* **替代方案：[Notesnook [v2]](https://affine.pro/)** 與 **[App [Beta]](https://example.com) 說明**');
    });

    it('應支援三星號粗斜體（***）錯置於超連結邊界之修復與空粗體（****）干擾排除', () => {
      const input = '**** **替代：[Notesnook**](https://affine.pro/) 以及 ***強調：[AFFiNE***](https://affine.pro/)';
      const output = fixMisplacedBoldLinks(input);
      expect(output).toBe('**** **替代：[Notesnook](https://affine.pro/)** 以及 ***強調：[AFFiNE](https://affine.pro/)***');
    });
  });

  describe('fixMisplacedBoldInlineCode() — Gemini 含有行內程式碼之粗體標記錯位修復 (Issue #20)', () => {
    it('應將行內程式碼末尾未配對的 ** 移至閉合反引號外側', () => {
      const input = '**絕對不要點選 `Wipe data/factory reset**` (這項才是清除資料)';
      expect(fixMisplacedBoldInlineCode(input)).toBe('**絕對不要點選 `Wipe data/factory reset`** (這項才是清除資料)');
    });

    it('應將行內程式碼開頭未配對的 ** 移至開啟反引號外側', () => {
      const input = '請注意 `**Wipe data/factory reset` 絕對不要點選**！';
      expect(fixMisplacedBoldInlineCode(input)).toBe('請注意 **`Wipe data/factory reset` 絕對不要點選**！');
    });

    it('應支援同行多組錯位粗體行內程式碼與三星號粗斜體（***）修復', () => {
      const input = '請選擇**`Apply update from ADB**`，***絕對不要點選 `Wipe data/factory reset***`！';
      expect(fixMisplacedBoldInlineCode(input)).toBe('請選擇**`Apply update from ADB`**，***絕對不要點選 `Wipe data/factory reset`***！');
    });

    it('不應誤改已閉合粗體內或獨立存在的合法程式碼星號（如 `char**`、`src/**`、`**kwargs`、`void **`、`**粗體**`）', () => {
      const validCases = [
        '**在 C 語言中使用 `char**` 來處理字串陣列**',
        '**請檢查 `src/**` 目錄下的設定**',
        '**在 Python 中使用 `**kwargs` 傳遞參數**',
        '一般段落中的 `char**`、`src/**`、`**kwargs` 與 `**粗體語法**` 不應被改動。',
        '**未閉合但含空白的指標 `void **`',
        '```cpp\n// 圍欄程式碼區塊不應被修改\n**絕對不要點選 `Wipe data/factory reset**`\n```',
      ].join('\n');
      expect(fixMisplacedBoldInlineCode(validCases)).toBe(validCases);
    });

    it('當未閉合粗體同時包含合法 `char**` 與末尾錯位 `free**` 時，應僅修復末尾錯位標記', () => {
      const input = '**請勿對 `char**` 直接呼叫 `free**`';
      expect(fixMisplacedBoldInlineCode(input)).toBe('**請勿對 `char**` 直接呼叫 `free`**');
    });

    it('與 fixMisplacedBoldLinks 及 fixOrphanedNestedIndentation 串聯時，應支援超連結內嵌行內程式碼與純粗體父清單縮排', () => {
      const input = `* **替代方案：[\`Notesnook**\`](https://notesnook.com)
* 支援端到端加密與跨平台同步。`;
      const { formatted, changed } = fixMarkdownFormatting(input);
      expect(changed).toBe(true);
      expect(formatted).toBe(`* **替代方案：[\`Notesnook\`](https://notesnook.com)**
  * 支援端到端加密與跨平台同步。`);
    });
  });

  describe('Issue #21 與 Issue #22 數學公式格式保護與冪等性', () => {
    it('fixMarkdownFormatting 不應破壞 ```math 區塊與 $`...`$ 行內公式，且應具嚴格冪等性', () => {
      const input = [
        '```math',
        '\\text{Sleep Need} = \\text{Base Target} + \\min(90\\text{m},\\ 0.4 \\times \\text{Prior Sleep Debt}) + \\text{Strain Bonus}_{\\le 45\\text{m}}',
        '```',
        '',
        '- **最大攝氧量 $`\\text{VO}_2\\max`$ 推估**：使用（$`0.2 \\times \\text{配速}_{\\text{m/min}} + 3.5`$）搭配 $`\\%\\text{HRR}`$。',
      ].join('\n');

      const first = fixMarkdownFormatting(input);
      expect(first.formatted).toContain('```math');
      expect(first.formatted).toContain('\\times \\text{Prior Sleep Debt}');
      expect(first.formatted).toContain('_{\\le 45\\text{m}}');
      expect(first.formatted).toContain('$`\\text{VO}_2\\max`$');
      expect(first.formatted).toContain('$`0.2 \\times \\text{配速}_{\\text{m/min}} + 3.5`$');
      expect(first.formatted).toContain('$`\\%\\text{HRR}`$');

      const second = fixMarkdownFormatting(first.formatted);
      expect(second.changed).toBe(false);
      expect(second.formatted).toBe(first.formatted);
    });
  });

  describe('CommonMark §6.1 / §4.5 多反引號行內程式碼與圍欄遮罩回歸測試', () => {
    it('應完整保留 README 核心功能表（含同行雙 ` ``` ` 區塊）且二次執行嚴格冪等', () => {
      const readmeTable = [
        '## 🌟 核心功能詳解 (Key Features)',
        '',
        '### 1. ✨ AI / Gemini 排版智慧「自動修正」引擎 (`Alt + F`)',
        '專門解決從各大 AI 聊天介面複製內容時常見的格式損毀問題：',
        '',
        '| 常見 AI 複製排版問題 | 修正前範例 | 自動修正後結果 |',
        '| :--- | :--- | :--- |',
        '| **Gemini 雙重超連結** | `[[官方文件](https://example.com)](https://example.com)` | `[官方文件](https://example.com)` |',
        '| **粗體與超連結錯位** | `**替代方案：[Notesnook**](https://notesnook.com)` | `**替代方案：[Notesnook](https://notesnook.com)**` |',
        '| **粗體與行內程式碼錯位** | `` **絕對不要點選 `Wipe data/factory reset**` `` | `` **絕對不要點選 `Wipe data/factory reset`** `` |',
        '| **遺失巢狀子清單縮排** | 父項以冒號 `：` 結尾或為純粗體標題，下方子項目卻未縮排 | 自動辨識階層並為下方子清單補齊 2 格空格縮排 |',
        '| **單行黏合清單** | `重點如下： * **第一點** 說明。 * **第二點** 說明。` | 自動於清單標記處換行拆分為獨立清單項目 |',
        '| **斷裂或殘缺的表格** | 表格儲存格跨行斷裂、夾雜空白行、孤立 `\\|` 或頭尾漏掉 `\\|` | 自動縫合跨行內容、剔除孤立管線並還原標準表格 |',
        '| **LaTeX 比較與數學符號** | `$\\le$`、`$\\ge$`、`$\\neq$`、`$\\approx$`、`$\\pm$`、`$\\times$`、`$\\div$`、`$\\degree$`、`$\\sim$`、`$\\infty$` | 自動轉為標準 Unicode 符號 `≤`、`≥`、`≠`、`≈`、`±`、`×`、`÷`、`°`、`~`、`∞` |',
        '| **粗體失效與中英間距** | `** 粗體 **`、`了**「引號粗體」**是`、`使用**React**框架` | `**粗體**`、`了 **「引號粗體」** 是`、`使用 **React** 框架` |',
        '| **標題、清單與待辦語法** | `#標題`、`-項目`、`-[x]完成任務`、未閉合的 ` ``` ` 區塊 | `# 標題`、`- 項目`、`- [x] 完成任務`、自動補齊結尾 ` ``` ` |',
        '| **隱形字元與多餘空行** | 夾帶零寬空格（`\\u200B`~`\\u2060`、`\\uFEFF`）或連續多行空白 | 自動清除隱形字元並將連續空行壓縮為標準雙換行 |',
      ].join('\n');

      const first = fixMarkdownFormatting(readmeTable);
      expect(first.changed).toBe(false);
      expect(first.fixesSummary).toEqual([]);
      expect(first.formatted).toBe(readmeTable);

      const second = fixMarkdownFormatting(first.formatted);
      expect(second.changed).toBe(false);
      expect(second.formatted).toBe(readmeTable);

      const html = renderMarkdownToHtml(first.formatted);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const rows = doc.querySelectorAll('tbody tr');
      expect(rows.length).toBe(10);

      const row9Cells = rows[8].querySelectorAll('td');
      expect(row9Cells.length).toBe(3);
      expect(row9Cells[0].textContent?.trim()).toBe('標題、清單與待辦語法');
      expect(row9Cells[2].textContent).toContain('自動補齊結尾 ```');

      const row10Cells = rows[9].querySelectorAll('td');
      expect(row10Cells.length).toBe(3);
      expect(row10Cells[0].textContent?.trim()).toBe('隱形字元與多餘空行');
      expect(row10Cells[1].textContent).toContain('\\u200B');
    });

    it('應在含多反引號行內程式碼之破損表格中精準修復空行與漏尾管線而不吞噬欄位分隔符', () => {
      const broken = [
        '| 項目 | 語法 | 輸出 |',
        '| :--- | :--- | :--- |',
        '| 圍欄區塊 | 未閉合的 ` ``` ` 語法 | 補齊 ` ``` `',
        '',
        '| 管線字元 | 使用 `` `a | b` `` 示範 | 完整保留 ` ``` ` 與管線 |',
        '| 下一列 | 說明 | 完成 |',
      ].join('\n');

      const expected = [
        '| 項目 | 語法 | 輸出 |',
        '| :--- | :--- | :--- |',
        '| 圍欄區塊 | 未閉合的 ` ``` ` 語法 | 補齊 ` ``` ` |',
        '| 管線字元 | 使用 `` `a | b` `` 示範 | 完整保留 ` ``` ` 與管線 |',
        '| 下一列 | 說明 | 完成 |',
      ].join('\n');

      const first = fixMarkdownFormatting(broken);
      expect(first.changed).toBe(true);
      expect(first.formatted).toBe(expected);

      const second = fixMarkdownFormatting(first.formatted);
      expect(second.changed).toBe(false);
      expect(second.formatted).toBe(expected);
    });

    it('應正確處理表格內反斜線逸出反引號、區段內結尾反斜線以及 \\| 與 \\\\| 邊界', () => {
      const table = [
        '| 情境 | 欄位 A | 欄位 B |',
        '| :--- | :--- | :--- |',
        '| 逸出反引號 | \\`文字 | 尾端 `程式碼` |',
        '| 區段內反斜線 | `C:\\Temp\\` | 正常第二欄 |',
        '| 單反斜線管線 | 保留 \\| 在同欄 | 第二欄 |',
        '| 雙反斜線管線 | 結尾反斜線\\\\| 第二欄 |',
      ].join('\n');

      const expected = [
        '| 情境 | 欄位 A | 欄位 B |',
        '| :--- | :--- | :--- |',
        '| 逸出反引號 | \\`文字 | 尾端 `程式碼` |',
        '| 區段內反斜線 | `C:\\Temp\\` | 正常第二欄 |',
        '| 單反斜線管線 | 保留 \\| 在同欄 | 第二欄 |',
        '| 雙反斜線管線 | 結尾反斜線\\\\ | 第二欄 |',
      ].join('\n');

      const first = fixMarkdownFormatting(table);
      expect(first.changed).toBe(true);
      expect(first.formatted).toBe(expected);

      const second = fixMarkdownFormatting(first.formatted);
      expect(second.changed).toBe(false);
      expect(second.formatted).toBe(expected);

      const html = renderMarkdownToHtml(first.formatted);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const rows = doc.querySelectorAll('tbody tr');
      expect(rows.length).toBe(4);
      rows.forEach((row) => {
        expect(row.querySelectorAll('td').length).toBe(3);
      });
      expect(rows[1].querySelectorAll('td')[1].textContent).toBe('C:\\Temp\\');
      expect(rows[2].querySelectorAll('td')[1].textContent).toContain('|');
      expect(rows[3].querySelectorAll('td')[1].textContent).toBe('結尾反斜線\\');
      expect(rows[3].querySelectorAll('td')[2].textContent).toBe('第二欄');
    });

    it('應依 CommonMark §4.5 正確隔離行內多反引號、4 反引號圍欄與未閉合波浪號／反引號圍欄', () => {
      // 1. 行內出現 ```` ``` ```` 或跨行分散的 ` ``` ` 時，不應誤判為圍欄區塊而跳過中間修復
      const inlineTicksDoc = [
        '第一段示範 ```` ``` ```` 與 ` ``` ` 符號。',
        '',
        '中間數值 A $\\le$ 10，來源 [[官方](https://example.com)](https://example.com)。',
        '',
        '* **父項目**：',
        '* 子項目應正常縮排。',
        '',
        '末段再次提及 ` ``` ` 標記。',
      ].join('\n');

      const inlineRes = fixMarkdownFormatting(inlineTicksDoc);
      expect(inlineRes.changed).toBe(true);
      expect(inlineRes.formatted).toContain('中間數值 A ≤ 10，來源 [官方](https://example.com)。');
      expect(inlineRes.formatted).toContain('* **父項目**：\n  * 子項目應正常縮排。');
      expect(fixMarkdownFormatting(inlineRes.formatted).changed).toBe(false);

      // 2. 4 反引號圍欄內含未閉合 ```js、破損表格與 Python ** 運算子時，應完全保留且不誤補 ```
      const fourBacktickFence = [
        '````markdown',
        '```js',
        'const x = a ** 2 + b ** 2;',
        '| A | B |',
        '| --- | --- |',
        '| 1',
        '| 2 |',
        '````',
      ].join('\n');

      const fenceRes = fixMarkdownFormatting(fourBacktickFence);
      expect(fenceRes.changed).toBe(false);
      expect(fenceRes.formatted).toBe(fourBacktickFence);

      // 3. 未閉合之 ~~~python 與 ````markdown 應於文末自動補齊對應閉合標記且具冪等性
      const unclosedTilde = '~~~python\nprint("hello")';
      const tildeRes = fixMarkdownFormatting(unclosedTilde);
      expect(tildeRes.changed).toBe(true);
      expect(tildeRes.formatted).toBe('~~~python\nprint("hello")\n~~~\n');
      expect(fixMarkdownFormatting(tildeRes.formatted).changed).toBe(false);

      const unclosedFour = '````markdown\n```js\nconst a = 1;';
      const fourRes = fixMarkdownFormatting(unclosedFour);
      expect(fourRes.changed).toBe(true);
      expect(fourRes.formatted).toBe('````markdown\n```js\nconst a = 1;\n````\n');
      expect(fixMarkdownFormatting(fourRes.formatted).changed).toBe(false);
    });
  });

  describe('SAMPLE_MARKDOWN 範例模板排版品質驗證', () => {
    it('範例模板本身應符合所有排版與格式標準，執行 fixMarkdownFormatting 應回傳 changed: false', () => {
      const result = fixMarkdownFormatting(SAMPLE_MARKDOWN);
      expect(result.changed).toBe(false);
      expect(result.fixesSummary).toEqual([]);
      expect(result.formatted).toBe(SAMPLE_MARKDOWN);
    });
  });
});
