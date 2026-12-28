import type { Folder, NoteMeta, NoteStore } from './NoteStore';
import { extension } from './tauriStore';

const normalize = (s: string) => s.replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '').toLowerCase();

/** Keeps notes in memory only. Used by tests and when the interface runs in a plain browser.
 * Secure folders are only acted out here: nothing is encrypted and nobody is asked for a fingerprint. */
export function createMemoryStore(): NoteStore {
  const folders: Folder[] = [];
  const notes: (NoteMeta & { content: string; text: string; links: string[] })[] = [];
  const images = new Map<string, string>();
  let open = false;
  let code = '';
  const inSecure = (id: string | null): boolean => {
    const f = folders.find((x) => x.id === id);
    return !!f && (f.secure || inSecure(f.parentId));
  };
  const need = (secure: boolean) => { if (secure && !open) throw new Error('locked'); };
  const note = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) throw new Error('Note not found');
    return n;
  };
  const folder = (id: string) => folders.find((x) => x.id === id)!;
  const subtree = (id: string): string[] => [id, ...folders.filter((f) => f.parentId === id).flatMap((f) => subtree(f.id))];
  const remove = <T>(list: T[], test: (x: T) => boolean) => {
    for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) list.splice(i, 1);
  };

  return {
    async load() {
      const hidden = (id: string | null) => !open && inSecure(id);
      return structuredClone({
        vault: !folders.some((f) => f.secure) ? 'none' as const : open ? 'open' as const : 'locked' as const,
        lockedInTrash: notes.filter((n) => n.trashRoot === n.id && hidden(n.folderId)).length,
        folders: folders.filter((f) => !hidden(f.parentId)),
        notes: notes.filter((n) => !hidden(n.folderId)).map(({ content: _c, text: _t, links: _l, ...meta }) => ({ ...meta, secure: inSecure(meta.folderId) })),
      });
    },
    async noteContent(id) {
      const n = notes.find((x) => x.id === id);
      need(inSecure(n?.folderId ?? null));
      return n?.content ?? null;
    },
    async createNote(n) {
      need(inSecure(n.folderId));
      const t = Date.now();
      notes.push({ favorite: false, tags: [], secure: false, ...n, createdAt: t, updatedAt: t, deletedAt: null, trashRoot: null });
    },
    async saveNote(id, body) {
      return Object.assign(note(id), body, { updatedAt: Date.now() }).updatedAt;
    },
    async moveNote(id, folderId) { need(inSecure(note(id).folderId) || inSecure(folderId)); note(id).folderId = folderId; },
    async setFavorite(id, on) { note(id).favorite = on; },
    async setTags(id, tags) { note(id).tags = [...new Set(tags.map((t) => t.trim()).filter(Boolean))]; },
    async createFolder(id, parentId, name) { need(inSecure(parentId)); folders.push({ id, parentId, name, secure: false, deletedAt: null, trashRoot: null }); },
    async renameFolder(id, name) { need(inSecure(id)); folder(id).name = name; },
    async moveFolder(id, parentId) {
      if (parentId && subtree(id).includes(parentId)) throw new Error('A folder cannot be moved into itself.');
      need(inSecure(id) || inSecure(parentId));
      folder(id).parentId = parentId;
    },
    async trashNote(id) { Object.assign(note(id), { deletedAt: Date.now(), trashRoot: id }); },
    async trashFolder(id) {
      const ids = subtree(id);
      need(ids.some(inSecure));
      const mark = { deletedAt: Date.now(), trashRoot: id };
      for (const f of folders) if (ids.includes(f.id) && !f.deletedAt) Object.assign(f, mark);
      for (const n of notes) if (n.folderId && ids.includes(n.folderId) && !n.deletedAt) Object.assign(n, mark);
    },
    async restore(id) {
      for (const x of [...folders, ...notes]) if (x.trashRoot === id) Object.assign(x, { deletedAt: null, trashRoot: null });
      const gone = (f: string | null) => !!f && !!folder(f)?.deletedAt;
      for (const f of folders) if (f.id === id && gone(f.parentId)) f.parentId = null;
      for (const n of notes) if (n.id === id && gone(n.folderId)) n.folderId = null;
    },
    async purge(id) {
      const match = (x: Folder | NoteMeta) => !!x.deletedAt && (id === null || x.trashRoot === id);
      need(folders.some((f) => match(f) && inSecure(f.id)) || notes.some((n) => match(n) && inSecure(n.folderId)));
      remove(notes, match);
      remove(folders, match);
      const left = new Set(folders.map((f) => f.id));
      for (const n of notes) if (n.folderId && !left.has(n.folderId)) n.folderId = null;
    },
    async search(query) {
      const terms = normalize(query).split(/\s+/).filter(Boolean);
      if (!terms.length) return [];
      return notes
        .filter((n) => !n.deletedAt && (open || !inSecure(n.folderId)) && terms.every((t) => normalize(n.title).includes(t) || normalize(n.text).includes(t)))
        .map((n) => {
          const text = n.text.replace(/\s/g, ' ');
          const at = text.toLowerCase().indexOf(terms[0]);
          if (at < 0) return { id: n.id, before: text.slice(0, 120), hit: '', after: '' };
          const end = at + terms[0].length;
          return { id: n.id, before: text.slice(Math.max(0, at - 40), at), hit: text.slice(at, end), after: text.slice(end, end + 80) };
        });
    },
    async backlinks(id) {
      return notes.filter((n) => n.id !== id && !n.deletedAt && (open || !inSecure(n.folderId)) && n.links.includes(id)).map((n) => n.id);
    },
    async saveImage(data) {
      const name = `${crypto.randomUUID()}.${extension(data.type)}`;
      images.set(name, URL.createObjectURL(data));
      return name;
    },
    imageUrl: (name) => images.get(name) ?? '',
    async vaultSetup() { open = false; code = 'TEST-TEST-TEST-TEST-TEST-TEST-TEST-TEST'; return code; },
    // Set sessionStorage.denyUnlock to act out a user who cancels the prompt.
    async vaultUnlock() { if (globalThis.sessionStorage?.getItem('denyUnlock')) throw new Error('cancelled'); open = true; },
    async vaultUnlockWithCode(typed) { if (typed.toUpperCase() !== code) throw new Error('wrong-code'); open = true; },
    async vaultLock() { open = false; },
    async vaultNewCode() { return 'NEWC-NEWC-NEWC-NEWC-NEWC-NEWC-NEWC-NEWC'; },
    async vaultUseCode(next) { need(true); code = next; },
    async secureFolder(id, on) { need(true); folder(id).secure = on; },
  };
}
