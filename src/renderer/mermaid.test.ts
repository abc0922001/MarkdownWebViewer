// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { wasm as allWasm } from 'ondine/compiler/wasm/all';
import {
  getActiveTheme,
  setMermaidTheme,
  initOndineRenderer,
  isMermaidFallbackLoaded,
  setMermaidFallbackLoader,
  renderMermaidDiagrams,
} from './mermaid';

describe('Mermaid / Ondine Renderer (主題切換與圖表渲染防護)', () => {
  beforeAll(() => {
    // 於單元測試環境注入內嵌 Base64 WASM 模組，免除外部 HTTP Fetch 相依
    initOndineRenderer(allWasm);
  });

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

  describe('圖表渲染管線 (renderMermaidDiagrams with Ondine)', () => {
    it('容器內無任何 .mermaid-diagram 時，應快速返回 true', async () => {
      const container = document.createElement('div');
      const result = await renderMermaidDiagrams(container);
      expect(result).toBe(true);
    });

    it('冷啟動在淺色主題下渲染流程圖，應透過 Ondine 產生具備 ondine-flowchart 類別與 light 主題標記之 SVG', async () => {
      document.documentElement.className = 'light';

      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent('graph TD\nA[開始] --> B[結束]');
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(diagramEl.classList.contains('rendered')).toBe(true);
      expect(diagramEl.dataset.theme).toBe('light');

      const svg = diagramEl.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.classList.contains('ondine')).toBe(true);
      expect(svg?.classList.contains('ondine-flowchart')).toBe(true);
      expect(svg?.getAttribute('data-theme')).toBe('light');
      expect(svg?.textContent).toContain('開始');
      expect(svg?.textContent).toContain('結束');
    });

    it('先切換至深色主題後首次貼入圖表，應正確吃到 dark 主題標記', async () => {
      document.documentElement.className = 'light';
      setMermaidTheme('light');

      // 模擬使用者先將介面切換為深色主題，隨後才首次渲染新貼入之圖表
      document.documentElement.className = 'dark';
      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent('graph TD\nX[深色] --> Y[套用]');
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const ok = await renderMermaidDiagrams(container, 'dark');
      expect(ok).toBe(true);
      expect(diagramEl.dataset.theme).toBe('dark');
      expect(diagramEl.querySelector('svg')?.getAttribute('data-theme')).toBe('dark');
    });

    it('切換至深色主題後，應自動套用 dark 主題標記並渲染 Ondine SVG', async () => {
      document.documentElement.className = 'dark';

      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent('graph TD\nC[步驟1] --> D[步驟2]');
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'dark');
      expect(result).toBe(true);
      expect(diagramEl.classList.contains('rendered')).toBe(true);
      expect(diagramEl.dataset.theme).toBe('dark');

      const svg = diagramEl.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.classList.contains('ondine')).toBe(true);
      expect(svg?.getAttribute('data-theme')).toBe('dark');
    });

    it('切換至深色主題後再切回淺色主題，應正確更新為 light 主題標記', async () => {
      // 1. 先設為深色並渲染
      document.documentElement.className = 'dark';
      const containerDark = document.createElement('div');
      const diagramDark = document.createElement('div');
      diagramDark.className = 'mermaid-diagram';
      diagramDark.dataset.raw = encodeURIComponent('graph TD\nA[節點A] --> B[節點B]');
      containerDark.appendChild(diagramDark);
      document.body.appendChild(containerDark);

      await renderMermaidDiagrams(containerDark, 'dark');
      expect(diagramDark.dataset.theme).toBe('dark');

      // 2. 切回淺色並渲染
      document.documentElement.className = 'light';
      const containerLight = document.createElement('div');
      const diagramLight = document.createElement('div');
      diagramLight.className = 'mermaid-diagram';
      diagramLight.dataset.raw = encodeURIComponent('graph TD\nA[節點A] --> B[節點B]');
      containerLight.appendChild(diagramLight);
      document.body.appendChild(containerLight);

      const result = await renderMermaidDiagrams(containerLight, 'light');
      expect(result).toBe(true);
      expect(diagramLight.classList.contains('rendered')).toBe(true);
      expect(diagramLight.dataset.theme).toBe('light');

      const svg = diagramLight.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('data-theme')).toBe('light');
    });

    it('冷啟動在淺色主題下渲染時序圖 (sequenceDiagram)，應成功產生 ondine-sequence SVG 且不拋錯', async () => {
      document.documentElement.className = 'light';

      const seqCode = `sequenceDiagram
        autonumber
        actor User as 使用者
        participant CM as CodeMirror
        User->>CM: 輸入文字
        CM-->>User: 呈現畫面`;

      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent(seqCode);
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(diagramEl.classList.contains('rendered')).toBe(true);

      const svg = diagramEl.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.classList.contains('ondine')).toBe(true);
      expect(svg?.classList.contains('ondine-sequence')).toBe(true);
    });

    it('當語法不完整或錯誤時，應攔截 RenderError 並觸發 Error Boundary 提示', async () => {
      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      // 故意提供破損不合法的 Mermaid 語法
      diagramEl.dataset.raw = encodeURIComponent('graph TD\n[BrokenSyntax???');
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container);
      expect(result).toBe(false);

      const errorBoundary = diagramEl.querySelector('.mermaid-error');
      expect(errorBoundary).not.toBeNull();
      expect(errorBoundary?.textContent).toContain('Mermaid 圖表解析中');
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

  describe('官方 Mermaid Fallback 渲染管線 (Issue #23)', () => {
    const zenumlCode = `zenuml
  title 訂單建立流程
  Client->OrderService.create() {
    DB.insert()
    return ok
  }`;

    const jsonCode = `json
  { "engine": "Ondine WASM", "fallback": "mermaid 13.0.0" }`;

    it('Ondine 可成功渲染 flowchart 與 sequenceDiagram 時，不應觸發官方 mermaid 載入', async () => {
      const spyLoader = vi.fn(async () => {
        throw new Error('Should not be called');
      });
      setMermaidFallbackLoader(spyLoader);

      const container = document.createElement('div');
      const flowEl = document.createElement('div');
      flowEl.className = 'mermaid-diagram';
      flowEl.dataset.raw = encodeURIComponent('graph TD\nA[開始] --> B[結束]');
      const seqEl = document.createElement('div');
      seqEl.className = 'mermaid-diagram';
      seqEl.dataset.raw = encodeURIComponent('sequenceDiagram\nA->>B: Hello');
      container.append(flowEl, seqEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(true);
      expect(spyLoader).not.toHaveBeenCalled();
      expect(isMermaidFallbackLoaded()).toBe(false);
      expect(flowEl.dataset.renderer).toBe('ondine');
      expect(seqEl.dataset.renderer).toBe('ondine');
    });

    it('Ondine 不支援之 zenuml 與 json 圖表應透過官方 mermaid Fallback 成功渲染', async () => {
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
      expect(jsonSvg?.textContent).toContain('Ondine WASM');
    }, 20000);

    it('Fallback 圖表在淺色與深色主題下應正確切換 data-theme 與內嵌色彩變數', async () => {
      setMermaidFallbackLoader(null);

      const containerLight = document.createElement('div');
      const lightEl = document.createElement('div');
      lightEl.className = 'mermaid-diagram';
      lightEl.dataset.raw = encodeURIComponent(zenumlCode);
      containerLight.appendChild(lightEl);
      document.body.appendChild(containerLight);

      const lightOk = await renderMermaidDiagrams(containerLight, 'light');
      expect(lightOk).toBe(true);
      expect(lightEl.dataset.theme).toBe('light');
      const lightSvg = lightEl.querySelector('svg');
      expect(lightSvg?.getAttribute('data-theme')).toBe('light');
      expect(lightSvg?.getAttribute('style')).toContain('#08090A');

      document.documentElement.className = 'dark';
      const containerDark = document.createElement('div');
      const darkEl = document.createElement('div');
      darkEl.className = 'mermaid-diagram';
      darkEl.dataset.raw = encodeURIComponent(zenumlCode);
      containerDark.appendChild(darkEl);
      document.body.appendChild(containerDark);

      const darkOk = await renderMermaidDiagrams(containerDark, 'dark');
      expect(darkOk).toBe(true);
      expect(darkEl.dataset.theme).toBe('dark');
      const darkSvg = darkEl.querySelector('svg');
      expect(darkSvg?.getAttribute('data-theme')).toBe('dark');
      expect(darkSvg?.getAttribute('style')).toContain('#F7F8F8');
    }, 20000);

    it('雙邊皆失敗之語法錯誤應保留 Ondine 行列資訊且不殘留暫態節點', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const brokenEl = document.createElement('div');
      brokenEl.className = 'mermaid-diagram';
      brokenEl.dataset.raw = encodeURIComponent('graph TD\n[BrokenSyntax???');
      container.appendChild(brokenEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(false);

      const errorEl = brokenEl.querySelector('.mermaid-error');
      expect(errorEl).not.toBeNull();
      expect(errorEl?.textContent).toContain('[行 2, 欄 1]');
      expect(document.body.querySelectorAll('[id^="dmermaid-fallback-"]').length).toBe(0);
    }, 20000);

    it('多張圖表混合時應彼此隔離：Ondine、Fallback 皆正常繪製，破損圖表顯示錯誤', async () => {
      setMermaidFallbackLoader(null);

      const container = document.createElement('div');
      const ondineEl = document.createElement('div');
      ondineEl.className = 'mermaid-diagram';
      ondineEl.dataset.raw = encodeURIComponent('graph TD\nA[主引擎] --> B[正常]');

      const fallbackEl = document.createElement('div');
      fallbackEl.className = 'mermaid-diagram';
      fallbackEl.dataset.raw = encodeURIComponent(zenumlCode);

      const brokenEl = document.createElement('div');
      brokenEl.className = 'mermaid-diagram';
      brokenEl.dataset.raw = encodeURIComponent('graph TD\n[BrokenSyntax???');

      container.append(ondineEl, fallbackEl, brokenEl);
      document.body.appendChild(container);

      const result = await renderMermaidDiagrams(container, 'light');
      expect(result).toBe(false);

      expect(ondineEl.dataset.renderer).toBe('ondine');
      expect(ondineEl.querySelector('svg')).not.toBeNull();

      expect(fallbackEl.dataset.renderer).toBe('mermaid-fallback');
      expect(fallbackEl.querySelector('svg')).not.toBeNull();

      expect(brokenEl.querySelector('.mermaid-error')).not.toBeNull();
    }, 20000);

    it('離線或動態匯入失敗時應安全降級為錯誤提示，恢復後可重新載入成功', async () => {
      setMermaidFallbackLoader(() => Promise.reject(new Error('Network offline')));

      const container = document.createElement('div');
      const diagramEl = document.createElement('div');
      diagramEl.className = 'mermaid-diagram';
      diagramEl.dataset.raw = encodeURIComponent(zenumlCode);
      container.appendChild(diagramEl);
      document.body.appendChild(container);

      const failResult = await renderMermaidDiagrams(container, 'light');
      expect(failResult).toBe(false);
      expect(isMermaidFallbackLoaded()).toBe(false);
      expect(diagramEl.querySelector('.mermaid-error')).not.toBeNull();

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
