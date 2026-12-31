// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import type { HLJSApi } from 'highlight.js';
import { renderMarkdownToHtml, registerMarkdownHighlighter } from './markdown';
import {
  isHighlighterLoaded,
  renderCodeHighlight,
  setHighlightLoader,
} from './code-highlight';

describe('Code Highlight On-Demand Loader (code-highlight.ts)', () => {
  beforeEach(() => {
    setHighlightLoader(null, () => registerMarkdownHighlighter(null));
    vi.restoreAllMocks();
  });

  afterAll(() => {
    setHighlightLoader(null, () => registerMarkdownHighlighter(null));
  });

  it('無程式碼區塊或未指定語言之區塊不應標記 data-hljs-lang，亦不觸發載入器', async () => {
    const spyLoader = vi.fn(async () => (await import('highlight.js/lib/common')).default);
    setHighlightLoader(spyLoader);

    const container = document.createElement('div');
    container.innerHTML = renderMarkdownToHtml('一般段落\n\n```\nplain code <tag>\n```');

    expect(container.querySelectorAll('code[data-hljs-lang]').length).toBe(0);
    const ok = await renderCodeHighlight(container, registerMarkdownHighlighter);

    expect(ok).toBe(true);
    expect(spyLoader).not.toHaveBeenCalled();
    expect(isHighlighterLoaded()).toBe(false);
    expect(container.querySelector('pre.hljs > code')?.textContent).toBe('plain code <tag>\n');
  });

  it('未載入前降級輸出應保留相同結構與可複製純文字，載入完成後立即原地補色並轉為同步上色', async () => {
    const rawCode = 'const answer: number = 42;';
    const md = `\`\`\`typescript\n${rawCode}\n\`\`\``;

    const container = document.createElement('div');
    container.innerHTML = renderMarkdownToHtml(md);

    const codeBefore = container.querySelector('pre.hljs > code')!;
    expect(codeBefore).not.toBeNull();
    expect(codeBefore.className).toBe('language-typescript');
    expect(codeBefore.getAttribute('data-hljs-lang')).toBe('typescript');
    expect(codeBefore.textContent).toBe(`${rawCode}\n`);
    expect(codeBefore.querySelector('.hljs-keyword')).toBeNull();

    const ok = await renderCodeHighlight(container, registerMarkdownHighlighter);
    expect(ok).toBe(true);
    expect(isHighlighterLoaded()).toBe(true);

    // 載入完成後應立即原地補上色彩並移除 data-hljs-lang
    const codeAfter = container.querySelector('pre.hljs > code')!;
    expect(codeAfter.getAttribute('data-hljs-lang')).toBeNull();
    expect(codeAfter.querySelector('.hljs-keyword')).not.toBeNull();
    expect(codeAfter.textContent).toBe(`${rawCode}\n`);

    // 後續 renderMarkdownToHtml 應直接同步上色，不需再標記 data-hljs-lang
    const nextHtml = renderMarkdownToHtml(md);
    expect(nextHtml).toContain('hljs-keyword');
    expect(nextHtml).not.toContain('data-hljs-lang');
  });

  it('未知語言程式碼區塊：載入後應移除 data-hljs-lang、維持純文字、不丟例外且不重複觸發載入', async () => {
    const spyLoader = vi.fn(async () => (await import('highlight.js/lib/common')).default);
    setHighlightLoader(spyLoader);

    const md = '```unknownfoobar\nconst a = 1 < 2;\n```';
    const container = document.createElement('div');
    container.innerHTML = renderMarkdownToHtml(md);

    expect(container.querySelector('code[data-hljs-lang="unknownfoobar"]')).not.toBeNull();

    const ok = await renderCodeHighlight(container, registerMarkdownHighlighter);
    expect(ok).toBe(true);
    expect(spyLoader).toHaveBeenCalledTimes(1);

    const codeEl = container.querySelector('pre.hljs > code')!;
    expect(codeEl.getAttribute('data-hljs-lang')).toBeNull();
    expect(codeEl.className).toBe('language-unknownfoobar');
    expect(codeEl.textContent).toBe('const a = 1 < 2;\n');
    expect(codeEl.querySelector('[class^="hljs-"]')).toBeNull();

    // 已載入後再度渲染相同未知語言區塊，不應輸出 data-hljs-lang 或重試載入
    container.innerHTML = renderMarkdownToHtml(md);
    expect(container.querySelector('code[data-hljs-lang]')).toBeNull();
    const okSecond = await renderCodeHighlight(container, registerMarkdownHighlighter);
    expect(okSecond).toBe(true);
    expect(spyLoader).toHaveBeenCalledTimes(1);
  });

  it('離線載入失敗不應快取失敗狀態，恢復連線後下一次渲染應自動重試成功', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const realLoader = async (): Promise<HLJSApi> => (await import('highlight.js/lib/common')).default;
    const flakyLoader = vi
      .fn<() => Promise<HLJSApi>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(realLoader);

    setHighlightLoader(flakyLoader);

    const container = document.createElement('div');
    container.innerHTML = renderMarkdownToHtml('```javascript\nconst x = 1;\n```');

    // 第一次模擬離線失敗：回傳 false、觸發 onLoadError 回呼、維持純文字與 data-hljs-lang、不丟例外
    const loadErr = new Error('offline');
    flakyLoader.mockReset();
    flakyLoader.mockRejectedValueOnce(loadErr).mockImplementationOnce(realLoader);
    const onLoadError = vi.fn();
    const firstResult = await renderCodeHighlight(container, registerMarkdownHighlighter, onLoadError);
    expect(firstResult).toBe(false);
    expect(isHighlighterLoaded()).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(onLoadError).toHaveBeenCalledTimes(1);
    expect(onLoadError).toHaveBeenCalledWith(loadErr);
    const codeOffline = container.querySelector('pre.hljs > code')!;
    expect(codeOffline.getAttribute('data-hljs-lang')).toBe('javascript');
    expect(codeOffline.textContent).toBe('const x = 1;\n');

    // 第二次恢復連線：應自動重試載入並補上語法色彩
    const secondResult = await renderCodeHighlight(container, registerMarkdownHighlighter);
    expect(secondResult).toBe(true);
    expect(isHighlighterLoaded()).toBe(true);
    expect(flakyLoader).toHaveBeenCalledTimes(2);
    const codeOnline = container.querySelector('pre.hljs > code')!;
    expect(codeOnline.getAttribute('data-hljs-lang')).toBeNull();
    expect(codeOnline.querySelector('.hljs-keyword')).not.toBeNull();
  });
});
