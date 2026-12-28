/** Turning notes into Markdown files and back. */
import type { JSONContent } from '@tiptap/core';
import { fromMarkdown, toMarkdown } from './editor/extensions';
import { toBody } from './editor/document';
import type { Export, ImportedFile } from './platform';
import type { Folder, NewNote, NoteMeta } from './store/NoteStore';

const safe = (name: string, fallback: string) =>
  [...name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')].slice(0, 80).join('').trim() || fallback;

/** Returns `name`, or `name 2` and so on when it is already used. Case is ignored, as on a Mac disk. */
function unique(used: Set<string>, name: string): string {
  let out = name;
  for (let i = 2; used.has(out.toLowerCase().normalize()); i++) out = `${name} ${i}`;
  used.add(out.toLowerCase().normalize());
  return out;
}

const encode = (path: string) => path.split('/').map((p) => encodeURIComponent(p).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))).join('/');

function relative(fromFile: string, to: string): string {
  const from = fromFile.split('/').slice(0, -1);
  const target = to.split('/');
  while (from.length && target.length > 1 && from[0] === target[0]) { from.shift(); target.shift(); }
  return encode([...from.map(() => '..'), ...target].join('/'));
}

function map(node: JSONContent, fn: (n: JSONContent) => JSONContent): JSONContent {
  const next = fn(node);
  return next.content ? { ...next, content: next.content.map((c) => map(c, fn)) } : next;
}

export interface FullNote { meta: NoteMeta; doc: JSONContent }

function render(note: FullNote, path: string, paths: Map<string, string>, images: Map<string, string>, imageDir: string): string {
  const doc = map(note.doc, (n) => {
    if (n.type === 'noteLink') {
      const to = paths.get(n.attrs?.id);
      const text = n.attrs?.label || '—';
      return { type: 'text', text, ...(to ? { marks: [{ type: 'link', attrs: { href: relative(path, to) } }] } : {}) };
    }
    if (n.type === 'image' && String(n.attrs?.src).startsWith('image://')) {
      const name = n.attrs!.src.slice(8);
      const to = `${imageDir}/${name}`;
      images.set(to, name);
      return { ...n, attrs: { ...n.attrs, src: relative(path, to) } };
    }
    return n;
  });
  const front = [
    ...(note.meta.tags.length ? [`tags: ${JSON.stringify(note.meta.tags)}`] : []),
    ...(note.meta.favorite ? ['favorite: true'] : []),
  ];
  return (front.length ? `---\n${front.join('\n')}\n---\n\n` : '') + (note.meta.title ? `# ${note.meta.title}\n\n` : '') + toMarkdown(doc);
}

export function buildExport(notes: FullNote[], folders: Folder[], untitled: string): Export {
  const used = new Map<string, Set<string>>();
  const namesIn = (dir: string) => used.get(dir) ?? used.set(dir, new Set(dir ? [] : ['images'])).get(dir)!;
  const dirs = new Map<string | null, string>([[null, '']]);
  const live = folders.filter((f) => !f.deletedAt);
  const visit = (parent: string | null) => {
    for (const f of live.filter((x) => x.parentId === parent)) {
      const base = dirs.get(parent)!;
      dirs.set(f.id, (base ? base + '/' : '') + unique(namesIn(base), safe(f.name, untitled)));
      visit(f.id);
    }
  };
  visit(null);
  const paths = new Map<string, string>();
  for (const { meta } of notes) {
    const dir = dirs.get(meta.folderId) ?? '';
    paths.set(meta.id, `${dir ? dir + '/' : ''}${unique(namesIn(dir + '//files'), safe(meta.title, untitled))}.md`);
  }
  const images = new Map<string, string>();
  const files = notes.map((n) => ({ path: paths.get(n.meta.id)!, content: render(n, paths.get(n.meta.id)!, paths, images, 'images') }));
  return { files, images: [...images].map(([path, name]) => ({ path, name })), dirs: [...dirs.values()].filter(Boolean) };
}

export function buildSingleExport(note: FullNote, fileName: string): Export {
  const images = new Map<string, string>();
  const content = render(note, fileName, new Map(), images, fileName.replace(/\.md$/i, '') + '-images');
  return { files: [{ path: fileName, content }], images: [...images].map(([path, name]) => ({ path, name })), dirs: [] };
}

export const exportName = (title: string, untitled: string) => `${safe(title, untitled)}.md`;

function parseFile(content: string, fallbackTitle: string) {
  let body = content.replace(/\r\n?/g, '\n');
  let tags: string[] = [];
  let favorite = false;
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (front) {
    body = body.slice(front[0].length);
    const inline = /^tags:[ \t]*(\S.*)$/m.exec(front[1])?.[1];
    const list = /^tags:[ \t]*\n((?:[ \t]*- .*\n?)+)/m.exec(front[1])?.[1];
    const raw = inline ? inline.replace(/^\[|\]$/g, '').split(',') : list ? list.split('\n').map((l) => l.replace(/^\s*- /, '')) : [];
    tags = raw.map((t) => t.trim().replace(/^["']|["']$/g, '').replace(/^#/, '')).filter(Boolean);
    favorite = /^favorite:\s*true\s*$/m.test(front[1]);
  }
  const heading = /^\s*# +(.+?)\s*#*\s*(?:\n|$)/.exec(body);
  if (heading) body = body.slice(heading[0].length);
  return { title: heading?.[1] ?? fallbackTitle, tags, favorite, doc: fromMarkdown(body) };
}

function resolvePath(fromFile: string, href: string): string | null {
  let path: string;
  try { path = decodeURIComponent(href.split('#')[0]); } catch { return null; }
  if (!path || /^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith('/')) return null;
  const parts = fromFile.split('/').slice(0, -1);
  for (const p of path.split('/')) {
    if (p === '..') { if (!parts.length) return null; parts.pop(); }
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/').normalize();
}

export interface ImportPlan {
  folders: { id: string; parentId: string | null; name: string }[];
  notes: NewNote[];
}

/** Rebuilds folders, tags, images and links between the imported files. */
export async function buildImport(files: ImportedFile[], importImage: (dir: string, path: string) => Promise<string | null>): Promise<ImportPlan> {
  const folders = new Map<string, { id: string; parentId: string | null; name: string }>();
  const folderFor = (dir: string): string | null => {
    if (!dir) return null;
    const known = folders.get(dir);
    if (known) return known.id;
    const cut = dir.lastIndexOf('/');
    const folder = { id: crypto.randomUUID(), parentId: folderFor(cut < 0 ? '' : dir.slice(0, cut)), name: dir.slice(cut + 1) };
    folders.set(dir, folder);
    return folder.id;
  };
  const ids = new Map(files.map((f) => [f.path.normalize(), crypto.randomUUID() as string]));
  const parsed = files.map((f) => ({ f, ...parseFile(f.content, f.path.split('/').pop()!.replace(/\.(md|markdown)$/i, '')) }));
  const titles = new Map(parsed.map((p) => [ids.get(p.f.path.normalize())!, p.title]));
  const notes: NewNote[] = [];
  for (const { f, title, tags, favorite, doc } of parsed) {
    const sources = new Set<string>();
    map(doc, (n) => { if (n.type === 'image' && n.attrs?.src) sources.add(n.attrs.src); return n; });
    const images = new Map<string, string>();
    for (const src of sources) {
      if (/^[a-z][a-z\d+.-]*:/i.test(src)) continue;
      let path = src;
      try { path = decodeURIComponent(src); } catch { /* keep the address as written */ }
      const name = await importImage(f.dir, path);
      if (name) images.set(src, `image://${name}`);
    }
    const linked = map(doc, (n) => {
      if (n.type === 'image' && images.has(n.attrs?.src)) return { ...n, attrs: { ...n.attrs, src: images.get(n.attrs!.src) } };
      const href = n.type === 'text' ? n.marks?.find((m) => m.type === 'link')?.attrs?.href : null;
      const id = href ? ids.get(resolvePath(f.path, href) ?? '') : undefined;
      return id ? { type: 'noteLink', attrs: { id, label: titles.get(id) ?? n.text } } : n;
    });
    const cut = f.path.lastIndexOf('/');
    notes.push({ id: ids.get(f.path.normalize())!, folderId: folderFor(cut < 0 ? '' : f.path.slice(0, cut)), tags, favorite, ...toBody(title, linked) });
  }
  return { folders: [...folders.values()], notes };
}
