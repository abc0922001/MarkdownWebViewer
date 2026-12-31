// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getActiveTheme,
  isPeleLoaded,
  setMermaidTheme,
  syncPeleThemeAttributes,
  relayoutPeleDiagrams,
  rerenderMermaidFallbacks,
  isMermaidFallbackLoaded,
  setMermaidFallbackLoader,
  renderMermaidDiagrams,
} from './mermaid';

describe('Mermaid / Pele Renderer (主題切換、重排與官方 Fallback 防護)', () => {
  beforeEach(() => {
    document.documentElement.className = 'light';
    document.body.innerHTML = '';
    // 抑制 JSDOM 未實作 Canvas getContext 之 stderr 輸出，使 mermaid 13 使用內建確定性字型度量表
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    setMermaidFallbackLoader(null);
    vi.restoreAllMocks();
    document.documentElement.className = 'light';
    document.body.innerHTML = '';
  });

  describe('主題偵測與狀態管理 (getActiveTheme & setMermaidTheme)', () => {
    it('isPeleLoaded 應於模組載入後回傳 true', () => {
      expect(isPeleLoaded()).toBe(true);
    });

    it('在 html class 為 light 時，getActiveTheme 應回傳 light', () => {
      document.documentElement.className = 'light';
      expect(getActiveTheme()).toBe('light');
    });

    it('在 html class 為 dark 時，getActiveTheme 應回傳 dark', () => {
      document.documentElement.className = 'dark';
      expect(getActiveTheme()).toBe('dark');
    });

    it('在 html 未帶有 dark 類別時，應預設回傳 light', () => {
      document.documentElement.className = '';
      expect(getActiveTheme()).toBe('light');
    });

    it('呼叫 setMermaidTheme 應正常運作不擲出例外', () => {
      expect(() => setMermaidTheme('dark')).not.toThrow();
      expect(() => setMermaidTheme('light')).not.toThrow();
    });
  });

  describe('圖表渲染管線 (renderMermaidDiagrams with Pele)', () => {
    it('容器內無任何 .mermaid-diagram 時，應快速返回 true', async () => {
      const container = document.createElement('div');
      const result = await renderMermaidDiagrams(container);
      expect(result).toBe(true);
    });

    it('應由 Pele 渲染 flowchart、sequence、class、state、ER、gantt 與 pie，且零觸發官方 Fallback', async () => {
      const spyLoader = vi.fn(async () => {
        throw new Error('Fallback should not be called');
      });
      setMermaidFallbackLoader(spyLoader);

      const cases = [
        { cls: 'pele-flowchart', code: 'graph TD\nA[開始] --> B[結束]', expectText: '開始' },
        {
          cls: 'pele-sequence',
          code: 'sequenceDiagram\nautonumber\nactor User as 使用者\nparticipant CM as CodeMirror\nUser->>CM: 輸入文字',
          expectText: 'CodeMirror',
        },
        { cls: 'pele-class', code: 'classDiagram\nclass Viewer { +render() }', expectText: 'Viewer' },
        { cls: 'pele-state', code: 'stateDiagram-v2\n[*] --> Active', expectText: 'Active' },
        { cls: 'pele-er', code: 'erDiagram\nCUSTOMER ||--o{ ORDER : places', expectText: 'CUSTOMER' },
        { cls: 'pele-gantt', code: 'gantt\ntitle 排程\n實作 :a1, 2026-01-01, 3d', expectText: '實作' },
        { cls: 'pele-pie', code: 'pie title 佔比\n"Pele" : 80\n"Fallback" : 20', expectText: 'Pele' },
      ];

      const container = document.createElement('div');
      const els = cases.map((tc) => {
        const el = document.createElement('div');
        el.className = 'mermaid-diagram';
        el.dataset.raw = encodeURIComponent(tc.code);
        container.appendChild(el);
        return el;
      });
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(spyLoader).not.toHaveBeenCalled();
      expect(isMermaidFallbackLoaded()).toBe(false);

      els.forEach((el, idx) => {
        expect(el.classList.contains('rendered')).toBe(true);
        expect(el.dataset.renderer).toBe('pele');
        expect(el.dataset.theme).toBe('light');
        const svg = el.querySelector('svg');
        expect(svg).not.toBeNull();
        expect(svg?.classList.contains('pele')).toBe(true);
        expect(svg?.classList.contains(cases[idx].cls)).toBe(true);
        expect(svg?.getAttribute('data-theme')).toBe('light');
        expect(svg?.getAttribute('style')).toContain('system-ui');
        expect(svg?.textContent).toContain(cases[idx].expectText);
      });
    });

    it('含 %%{init}%% 指令的圖表應由 Pele 正常渲染（忽略指令不失敗、不觸發 Fallback）', async () => {
      const spyLoader = vi.fn(async () => {
        throw new Error('Fallback should not be called');
      });
      setMermaidFallbackLoader(spyLoader);

      const container = document.createElement('div');
      const el = document.createElement('div');
      el.className = 'mermaid-diagram';
      el.dataset.raw = encodeURIComponent(
        '%%{init: {"theme": "forest", "themeVariables": {"primaryColor": "#ff0000"}}}%%\ngraph TD\nA[開始] --> B[結束]'
      );
      container.appendChild(el);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(spyLoader).not.toHaveBeenCalled();
      expect(el.dataset.renderer).toBe('pele');
      expect(el.querySelector('svg')?.classList.contains('pele-flowchart')).toBe(true);
    });

    it('深淺主題切換僅原地同步 data-theme 屬性，不重渲染 Pele SVG 節點', async () => {
      const container = document.createElement('div');
      const el = document.createElement('div');
      el.className = 'mermaid-diagram';
      el.dataset.raw = encodeURIComponent('graph TD\nA[節點A] --> B[節點B]');
      container.appendChild(el);
      document.body.appendChild(container);

      await renderMermaidDiagrams(container, 'light');
      const initialSvg = el.querySelector('svg');
      expect(initialSvg).not.toBeNull();
      expect(initialSvg?.getAttribute('data-theme')).toBe('light');

      setMermaidTheme('dark');
      syncPeleThemeAttributes(container, 'dark');
      expect(el.dataset.theme).toBe('dark');
      expect(el.querySelector('svg')).toBe(initialSvg);
      expect(initialSvg?.getAttribute('data-theme')).toBe('dark');

      syncPeleThemeAttributes(container, 'light');
      expect(el.dataset.theme).toBe('light');
      expect(el.querySelector('svg')).toBe(initialSvg);
      expect(initialSvg?.getAttribute('data-theme')).toBe('light');
    });

    it('寬流程圖於容器寬度從 0（編輯模式）切至 912px 再縮至 354px（412px 閱讀模式）應自動重排轉直向', async () => {
      const container = document.createElement('div');
      const el = document.createElement('div');
      el.className = 'mermaid-diagram';
      el.dataset.raw = encodeURIComponent(
        'flowchart LR\nA[Step 1] --> B[Step 2] --> C[Step 3] --> D[Step 4] --> E[Step 5]'
      );
      container.appendChild(el);
      document.body.appendChild(container);

      // 模擬在純編輯模式下渲染（寬度為 0）
      let mockWidth = 0;
      Object.defineProperty(el, 'clientWidth', {
        configurable: true,
        get: () => mockWidth,
      });

      const ok = await renderMermaidDiagrams(container, 'light');
      expect(ok).toBe(true);

      // 切回寬桌面模式（912px）：應觸發重排並維持橫向寬圖
      mockWidth = 912;
      expect(relayoutPeleDiagrams(container)).toBe(1);
      const wideSvg = el.querySelector('svg')!;
      expect(Number(wideSvg.getAttribute('width'))).toBeGreaterThan(
        Number(wideSvg.getAttribute('height'))
      );

      // 寬度未變動（差異 < 2px）時不應重排
      mockWidth = 913;
      expect(relayoutPeleDiagrams(container)).toBe(0);
      expect(el.querySelector('svg')).toBe(wideSvg);

      // 切換至 412px 手機直式（內寬約 354px < 640px）：應自動轉直向
      mockWidth = 354;
      expect(relayoutPeleDiagrams(container)).toBe(1);
      const narrowSvg = el.querySelector('svg')!;
      expect(Number(narrowSvg.getAttribute('height'))).toBeGreaterThan(
        Number(narrowSvg.getAttribute('width'))
      );
    });

    it('當原始碼為純空白時，應略過該節點且不產生錯誤', async () => {
      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent('   \n\t  ');
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container);
      expect(result).toBe(true);
      expect(diagramEl.querySelector('svg')).toBeNull();
    });
  });

  describe('官方 Mermaid Fallback 渲染管線 (Issue #23 / #24)', () => {
    const zenumlCode = `zenuml
  title 訂單建立流程
  Client->OrderService.create() {
    DB.insert()
    return ok
  }`;

    const jsonCode = `json
  { "engine": "Pele", "fallback": "mermaid 13.0.0" }`;

    it('含 markdownAlwaysOn: true 之 frontmatter 或 init 指令應主動轉交官方 mermaid 13 fallback；一般內文提及不得誤觸發', async () => {
      setMermaidFallbackLoader(null);

      const seqMarkdownFrontmatter = `---
config:
  sequence:
    markdownAlwaysOn: true
---
sequenceDiagram
  Alice->>Bob: Send **signed** \`POST /orders\`
  Bob-->>Alice: Return _201 Created_`;

      const seqMarkdownInit = `%%{init: {"sequence": {"markdownAlwaysOn": true}}}%%
sequenceDiagram
  Alice->>Bob: Send **signed**`;

      const seqLiteralBody = `sequenceDiagram
  Alice->>Bob: config markdownAlwaysOn: true`;

      const seqCommentedFrontmatter = `---
config:
  sequence:
    # markdownAlwaysOn: true
    mirrorActors: true
---
sequenceDiagram
  Alice->>Bob: Hello`;

      const container = document.createElement('div');
      const fmEl = document.createElement('div');
      fmEl.className = 'mermaid-diagram';
      fmEl.dataset.raw = encodeURIComponent(seqMarkdownFrontmatter);

      const initEl = document.createElement('div');
      initEl.className = 'mermaid-diagram';
      initEl.dataset.raw = encodeURIComponent(seqMarkdownInit);

      const literalEl = document.createElement('div');
      literalEl.className = 'mermaid-diagram';
      literalEl.dataset.raw = encodeURIComponent(seqLiteralBody);

      const commentedEl = document.createElement('div');
      commentedEl.className = 'mermaid-diagram';
      commentedEl.dataset.raw = encodeURIComponent(seqCommentedFrontmatter);

      container.append(fmEl, initEl, literalEl, commentedEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);

      // frontmatter 與 init 指令皆應轉交官方 mermaid 13 fallback 並正確呈現粗體／等寬／斜體 <tspan>
      expect(fmEl.dataset.renderer).toBe('mermaid-fallback');
      const fmSvg = fmEl.querySelector('svg');
      expect(fmSvg).not.toBeNull();
      expect(fmSvg?.innerHTML).toContain('<tspan font-weight="bold">signed</tspan>');
      expect(fmSvg?.innerHTML).toContain('<tspan font-family="monospace">POST /orders</tspan>');
      expect(fmSvg?.innerHTML).toContain('<tspan font-style="italic">201 Created</tspan>');

      expect(initEl.dataset.renderer).toBe('mermaid-fallback');
      expect(initEl.querySelector('svg')?.innerHTML).toContain('<tspan font-weight="bold">signed</tspan>');

      // 內文出現字樣或 frontmatter 註解行仍維持 Pele 主力渲染
      expect(literalEl.dataset.renderer).toBe('pele');
      expect(commentedEl.dataset.renderer).toBe('pele');
    }, 20000);

    it('Pele 不支援之 zenuml 與 json 圖表應透過官方 mermaid Fallback 成功渲染', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const zenumlEl = document.createElement('div');
      zenumlEl.className = 'mermaid-diagram';
      zenumlEl.dataset.raw = encodeURIComponent(zenumlCode);

      const jsonEl = document.createElement('div');
      jsonEl.className = 'mermaid-diagram';
      jsonEl.dataset.raw = encodeURIComponent(jsonCode);

      container.append(zenumlEl, jsonEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(isMermaidFallbackLoaded()).toBe(true);

      expect(zenumlEl.dataset.renderer).toBe('mermaid-fallback');
      expect(zenumlEl.classList.contains('rendered')).toBe(true);
      const zenumlSvg = zenumlEl.querySelector('svg');
      expect(zenumlSvg).not.toBeNull();
      expect(zenumlSvg?.classList.contains('mermaid')).toBe(true);
      expect(zenumlSvg?.textContent).toContain('OrderService');

      expect(jsonEl.dataset.renderer).toBe('mermaid-fallback');
      expect(jsonEl.classList.contains('rendered')).toBe(true);
      const jsonSvg = jsonEl.querySelector('svg');
      expect(jsonSvg).not.toBeNull();
      expect(jsonSvg?.classList.contains('mermaid')).toBe(true);
      expect(jsonSvg?.textContent).toContain('Pele');
    }, 20000);

    it('rerenderMermaidFallbacks 應僅重繪 Fallback 圖表而不重繪既有 Pele SVG', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const peleEl = document.createElement('div');
      peleEl.className = 'mermaid-diagram';
      peleEl.dataset.raw = encodeURIComponent('graph TD\nA[主引擎] --> B[正常]');

      const fallbackEl = document.createElement('div');
      fallbackEl.className = 'mermaid-diagram';
      fallbackEl.dataset.raw = encodeURIComponent(zenumlCode);

      container.append(peleEl, fallbackEl);
      document.body.appendChild(container);

      await renderMermaidDiagrams(container, 'light');
      const peleSvgRef = peleEl.querySelector('svg');
      expect(fallbackEl.querySelector('svg')?.getAttribute('style')).toContain('#08090A');

      document.documentElement.className = 'dark';
      const ok = await rerenderMermaidFallbacks(container, 'dark');
      expect(ok).toBe(true);
      expect(peleEl.querySelector('svg')).toBe(peleSvgRef);
      expect(fallbackEl.dataset.theme).toBe('dark');
      expect(fallbackEl.querySelector('svg')?.getAttribute('style')).toContain('#F7F8F8');
    }, 20000);

    it('雙邊皆失敗之語法錯誤應顯示「解析失敗」、保留 Pele 錯誤碼與行列定位，且不殘留暫態節點', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const brokenEl = document.createElement('div');
      brokenEl.className = 'mermaid-diagram';
      brokenEl.dataset.raw = encodeURIComponent('graph TD\n[BrokenSyntax???');
      container.appendChild(brokenEl);
      document.body.appendChild(container);

      const onFallbackLoadError = vi.fn();
      const result = await renderMermaidDiagrams(container, 'light', onFallbackLoadError);
      expect(result).toBe(false);
      // 雙邊皆已成功載入但語法錯誤，絕不應誤觸 onFallbackLoadError
      expect(onFallbackLoadError).not.toHaveBeenCalled();

      const errorEl = brokenEl.querySelector('.mermaid-error');
      expect(errorEl).not.toBeNull();
      expect(errorEl?.textContent).toContain('Mermaid 圖表解析失敗');
      expect(errorEl?.textContent).not.toContain('解析中');
      expect(errorEl?.textContent).toContain('[syntax]');
      expect(errorEl?.textContent).toContain('Parse error on line 2');
      expect(errorEl?.textContent).toContain('[行 2, 欄 1]');
      expect(document.body.querySelectorAll('[id^="dmermaid-fallback-"]').length).toBe(0);
    }, 20000);

    it('多張圖表混合時應彼此隔離：Pele、Fallback 皆正常繪製，破損圖表顯示錯誤', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const peleEl = document.createElement('div');
      peleEl.className = 'mermaid-diagram';
      peleEl.dataset.raw = encodeURIComponent('graph TD\nA[主引擎] --> B[正常]');

      const fallbackEl = document.createElement('div');
      fallbackEl.className = 'mermaid-diagram';
      fallbackEl.dataset.raw = encodeURIComponent(zenumlCode);

      const brokenEl = document.createElement('div');
      brokenEl.className = 'mermaid-diagram';
      brokenEl.dataset.raw = encodeURIComponent('graph TD\n[BrokenSyntax???');

      container.append(peleEl, fallbackEl, brokenEl);
      document.body.appendChild(container);

      const onFallbackLoadError = vi.fn();
      const result = await renderMermaidDiagrams(container, 'light', onFallbackLoadError);
      expect(result).toBe(false);
      // 雙邊皆已成功載入但語法錯誤，絕不應誤觸 onFallbackLoadError
      expect(onFallbackLoadError).not.toHaveBeenCalled();

      expect(peleEl.dataset.renderer).toBe('pele');
      expect(peleEl.querySelector('svg')).not.toBeNull();

      expect(fallbackEl.dataset.renderer).toBe('mermaid-fallback');
      expect(fallbackEl.querySelector('svg')).not.toBeNull();

      expect(brokenEl.querySelector('.mermaid-error')?.textContent).toContain('Mermaid 圖表解析失敗');
    }, 20000);

    it('離線或動態匯入失敗時應安全降級為錯誤提示並保留 unsupported-diagram 錯誤碼，恢復後可重新載入成功', async () => {
      const loadErr = new TypeError('Failed to fetch dynamically imported module: ./mermaid-fallback.js');
      setMermaidFallbackLoader(() => Promise.reject(loadErr));
      const onFallbackLoadError = vi.fn();

      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent(zenumlCode);
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const failResult = await renderMermaidDiagrams(container, 'light', onFallbackLoadError);
      expect(failResult).toBe(false);
      expect(isMermaidFallbackLoaded()).toBe(false);
      expect(onFallbackLoadError).toHaveBeenCalledTimes(1);
      expect(onFallbackLoadError).toHaveBeenCalledWith(loadErr);
      const errText = diagramEl.querySelector('.mermaid-error')?.textContent || '';
      expect(errText).toContain('Mermaid 圖表解析失敗');
      expect(errText).toContain('[unsupported-diagram]');

      // 恢復預設載入器後應能重新發起載入並成功渲染
      setMermaidFallbackLoader(null);
      const recoverResult = await renderMermaidDiagrams(container, 'light');
      expect(recoverResult).toBe(true);
      expect(isMermaidFallbackLoaded()).toBe(true);
      expect(diagramEl.dataset.renderer).toBe('mermaid-fallback');
      expect(diagramEl.querySelector('svg')).not.toBeNull();
    }, 20000);
  });
});
