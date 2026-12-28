import { Editor, type JSONContent } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { Autosave } from './autosave';
import { detectDirection, resolveDirections } from './direction';
import { isEmptyNote, cleanPastedHtml, extractLinks, extractText, looksLikeMarkdown, toBody } from './document';
import { applyMarkdown, documentExtensions, fromMarkdown, toMarkdown } from './extensions';

describe('direction', () => {
  it('follows the first letter', () => {
    expect(detectDirection('שלום world')).toBe('rtl');
    expect(detectDirection('Hello עולם')).toBe('ltr');
    expect(detectDirection('123 - "שלום"')).toBe('rtl');
    expect(detectDirection('مرحبا')).toBe('rtl');
    expect(detectDirection('12:30 …')).toBeNull();
  });

  const dirs = (md: string, fallback: 'rtl' | 'ltr' = 'rtl') => {
    const editor = new Editor({ extensions: documentExtensions(), content: fromMarkdown(md) });
    const out = resolveDirections(editor.state.doc, fallback);
    editor.destroy();
    return out;
  };
  it('lets empty lines follow the line above and keeps code left to right', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: { type: 'doc', content: [
      { type: 'paragraph' }, { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }, { type: 'paragraph' },
      { type: 'codeBlock', content: [{ type: 'text', text: 'שלום' }] },
    ] } });
    expect(resolveDirections(editor.state.doc, 'rtl').map((d) => d.dir)).toEqual(['rtl', 'ltr', 'ltr', 'ltr']);
    editor.destroy();
  });
  it('ignores inline code', () => expect(dirs('`npm` מתקין חבילות')[0].dir).toBe('rtl'));
  it('aligns list lines with the list', () => {
    expect(dirs('- שלום\n- Hello').map((d) => [d.dir, d.side])).toEqual([['rtl', 'rtl'], ['rtl', 'rtl'], ['ltr', 'rtl']]);
  });
  it('can be fixed and released', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: '<p>Hello</p>' });
    editor.commands.setBlockDirection('rtl');
    expect(editor.getJSON().content![0].attrs!.dir).toBe('rtl');
    expect(editor.getHTML()).toContain('data-dir="rtl"');
    editor.commands.setBlockDirection('rtl');
    expect(editor.getJSON().content![0].attrs!.dir).toBeNull();
    editor.destroy();
  });
});

describe('Markdown round trip', () => {
  const cases: Record<string, string> = {
    headings: '# כותרת\n\n## שנייה\n\n### Third',
    marks: 'טקסט **מודגש** ו-*נטוי* ו-~~מחוק~~ ו-`code`',
    link: '[אתר](https://example.com)',
    bullets: '- אחד\n- שתיים\n  - פנימי',
    numbers: '1. אחד\n2. שתיים',
    tasks: '- [x] בוצע\n- [ ] פתוח',
    quote: '> ציטוט',
    code: '```js\nconst a = 1;\n```',
    divider: 'לפני\n\n---\n\nאחרי',
    image: '![תיאור](image://abc.png)',
    noteLink: 'ראו [מפת דרכים \\[Q1\\]](note://1b2c-3d) להמשך',
    table: '| נושא | אחראי |\n| --- | --- |\n| חיפוש | דניאל |',
  };
  const strip = (n: JSONContent): JSONContent => JSON.parse(JSON.stringify(n));
  for (const [name, md] of Object.entries(cases)) {
    it(name, () => {
      const first = fromMarkdown(md);
      const editor = new Editor({ extensions: documentExtensions(), content: first });
      const doc = editor.getJSON();
      editor.destroy();
      const again = new Editor({ extensions: documentExtensions(), content: fromMarkdown(toMarkdown(doc)) });
      expect(strip(again.getJSON())).toEqual(strip(doc));
      again.destroy();
      const text = extractText(doc);
      if (name === 'noteLink') expect(text).toBe('ראו מפת דרכים [Q1] להמשך');
      if (name === 'table') expect(doc.content![0].type).toBe('table');
      if (name === 'tasks') expect(doc.content![0].type).toBe('taskList');
      if (name === 'image') expect(doc.content![0].type).toBe('image');
    });
  }
  it('gives an empty document for empty text', () => expect(fromMarkdown('').content).toHaveLength(1));
  it('escapes literal symbols', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2 * 3 * 4 and _x_ and # not' }] }] };
    expect(extractText(fromMarkdown(toMarkdown(doc)))).toBe('2 * 3 * 4 and _x_ and # not');
  });
});

describe('document', () => {
  it('collects links once', () => expect(extractLinks(fromMarkdown('[a](note://x) [b](note://y) [a](note://x)'))).toEqual(['x', 'y']));
  it('keeps formatting of blocks that were not edited as Markdown', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: '<p>one</p><p>two</p><p>two</p><img src="image://a.png">' });
    editor.chain().selectAll().setColor('var(--ink-red)').setFontSize('24px').setTextAlign('center').run();
    const styled = editor.getJSON();
    editor.destroy();
    const next = applyMarkdown(styled, toMarkdown(styled).replace('one', 'changed'));
    expect(extractText(next)).toBe('changed\ntwo\ntwo');
    expect(next.content![0].content![0].marks ?? []).toEqual([]);
    expect(next.content!.slice(1, 4)).toEqual(styled.content!.slice(1, 4));
  });
  it('saves and reloads text formatting', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: '<p>abc</p>' });
    editor.chain().selectAll().setColor('var(--ink-red)').setBackgroundColor('var(--fill-yellow)').setFontSize('24px').setFontFamily('serif').toggleUnderline().setTextAlign('center').run();
    const again = new Editor({ extensions: documentExtensions(), content: editor.getHTML() });
    expect(again.getJSON()).toEqual(editor.getJSON());
    expect(extractText(fromMarkdown(toMarkdown(editor.getJSON())))).toBe('abc');
    editor.destroy(); again.destroy();
  });
  it('sets line spacing for the selected paragraphs and keeps it', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: '<p>a</p><p>b</p>' });
    editor.chain().setTextSelection(1).setSpacing('2').run();
    expect(editor.getJSON().content!.map((n) => n.attrs!.spacing)).toEqual(['2', null]);
    const again = new Editor({ extensions: documentExtensions(), content: editor.getHTML() });
    expect(again.getJSON()).toEqual(editor.getJSON());
    editor.commands.setSpacing(null);
    expect(editor.getHTML()).toBe('<p>a</p><p>b</p>');
    editor.destroy(); again.destroy();
  });
  it('aligns only the selected table cells', () => {
    const editor = new Editor({ extensions: documentExtensions(), content: '<table><tr><td><p>a</p></td><td><p>b</p></td></tr></table>' });
    editor.commands.setTextSelection(4);
    editor.commands.setTextAlign('center');
    const cells = (editor.getJSON() as JSONContent).content![0].content![0].content!;
    expect(cells.map((c) => c.content![0].attrs!.textAlign)).toEqual(['center', null]);
    editor.destroy();
  });
  it('knows an empty note from one with only a title, image or table', () => {
    const doc = (html: string) => { const e = new Editor({ extensions: documentExtensions(), content: html }); const j = e.getJSON(); e.destroy(); return j; };
    expect(isEmptyNote(' ', doc('<p></p><ul><li><p> </p></li></ul>'))).toBe(true);
    expect(isEmptyNote('x', doc('<p></p>'))).toBe(false);
    for (const html of ['<p>a</p>', '<img src="image://a.png">', '<table><tr><td></td></tr></table>', '<hr>']) expect(isEmptyNote('', doc(html))).toBe(false);
  });
  it('cleans styles from other apps only', () => {
    expect(cleanPastedHtml('<p style="color: black; font-size: 9px"><b>x</b></p>')).not.toMatch(/color|font-size/);
    expect(cleanPastedHtml('<p data-pm-slice="1"><span style="color: red">x</span></p>')).toContain('color: red');
  });
  it('recognises Markdown', () => {
    for (const s of ['# x', '- a\n- b', 'a **b** c', '| a | b |']) expect(looksLikeMarkdown(s)).toBe(true);
    for (const s of ['שלום לכולם', 'a - b', '2 * 3 * 4', '#דחוף']) expect(looksLikeMarkdown(s)).toBe(false);
  });
});

describe('autosave', () => {
  const body = (t: string) => () => toBody(t, { type: 'doc' });
  it('waits for a pause, then saves the latest text', async () => {
    vi.useFakeTimers();
    const save = vi.fn(async () => {});
    const a = new Autosave(save, () => {});
    a.schedule('1', body('a'));
    a.schedule('1', body('ab'));
    await vi.advanceTimersByTimeAsync(500);
    expect(save.mock.calls).toEqual([['1', body('ab')()]]);
    vi.useRealTimers();
  });
  it('keeps failed content, but never over newer content', async () => {
    const states: string[] = [];
    let fail = true;
    const saved: string[] = [];
    const a: Autosave = new Autosave(async (_, b) => {
      if (fail) { fail = false; a.schedule('1', body('newer')); throw new Error('disk full'); }
      saved.push(b.title);
    }, (s) => states.push(s));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    a.schedule('1', body('old'));
    expect(await a.flush()).toBe(false);
    expect(states.at(-1)).toBe('failed');
    expect(await a.flush()).toBe(true);
    expect(saved).toEqual(['newer']);
    expect(states.at(-1)).toBe('saved');
  });
  it('flushes every note that is waiting', async () => {
    const saved: string[] = [];
    const a = new Autosave(async (id) => void saved.push(id), () => {});
    a.schedule('1', body('x'));
    a.schedule('2', body('y'));
    await Promise.all([a.flush(), a.flush()]);
    expect(saved).toEqual(['1', '2']);
  });
});
