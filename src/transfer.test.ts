import { expect, it } from 'vitest';
import { fromMarkdown } from './editor/extensions';
import { extractText } from './editor/document';
import type { Folder, NoteMeta } from './store/NoteStore';
import { buildExport, buildImport, buildSingleExport } from './transfer';

const meta = (id: string, title: string, folderId: string | null = null, more: Partial<NoteMeta> = {}): NoteMeta =>
  ({ id, title, folderId, favorite: false, createdAt: 0, updatedAt: 0, deletedAt: null, trashRoot: null, tags: [], secure: false, ...more });
const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, secure: false, parentId, deletedAt: null, trashRoot: null });

it('exports and re-imports folders, tags, links and images', async () => {
  const out = buildExport([
    { meta: meta('a', 'סיכום (1)', 'f2', { tags: ['דחוף', 'a b'], favorite: true }), doc: fromMarkdown('ראו [מפה](note://b)\n\n![x](image://p.png)') },
    { meta: meta('b', 'מפה: Q1/Q2', 'f1'), doc: fromMarkdown('חזרה ל[סיכום](note://a)') },
    { meta: meta('c', 'מפה  Q1 Q2', 'f1'), doc: fromMarkdown('') },
    { meta: meta('d', ''), doc: fromMarkdown('טקסט') },
  ], [folder('f1', 'עבודה'), folder('f2', 'פגישות', 'f1'), folder('f3', 'ריקה')], 'ללא כותרת');
  expect(out.files.map((f) => f.path)).toEqual(['עבודה/פגישות/סיכום (1).md', 'עבודה/מפה Q1 Q2.md', 'עבודה/מפה Q1 Q2 2.md', 'ללא כותרת.md']);
  expect(out.images).toEqual([{ path: 'images/p.png', name: 'p.png' }]);
  expect(out.dirs).toContain('ריקה');

  const asked: string[] = [];
  const plan = await buildImport(out.files.map((f) => ({ ...f, dir: '/x' })), async (_, p) => { asked.push(p); return 'new.png'; });
  expect(asked).toEqual(['../../images/p.png']);
  expect(plan.folders.map((f) => f.name).sort()).toEqual(['עבודה', 'פגישות'].sort());
  const [a, b, , d] = plan.notes;
  expect([a.title, a.tags, a.favorite]).toEqual(['סיכום (1)', ['דחוף', 'a b'], true]);
  expect(b.title).toBe('מפה: Q1/Q2');
  expect(a.links).toEqual([b.id]);
  expect(b.links).toEqual([a.id]);
  expect(a.content).toContain('image://new.png');
  expect(d.title).toBe('ללא כותרת');
  expect(d.text).toBe('טקסט');
});

it('exports one note with its images beside it', () => {
  const out = buildSingleExport({ meta: meta('a', 'שם'), doc: fromMarkdown('![x](image://p.png)') }, 'שם.md');
  expect(out.images[0].path).toBe('שם-images/p.png');
  expect(out.files[0].content.startsWith('# שם\n')).toBe(true);
});

it('reads front matter written by other apps', async () => {
  const { notes } = await buildImport([{ path: 'n.md', dir: '/', content: '---\r\ntags:\r\n  - one\r\n  - "two"\r\n---\r\ntext [w](https://a.b) [m](missing.md)' }], async () => null);
  expect(notes[0]).toMatchObject({ title: 'n', tags: ['one', 'two'], links: [] });
  expect(extractText(JSON.parse(notes[0].content))).toBe('text w m');
});
