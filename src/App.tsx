import type { Editor, JSONContent } from '@tiptap/core';
import { ChevronLeft, ChevronRight, Download, Ellipsis, FileText, Folder as FolderIcon, FolderInput, FolderPlus, LockKeyhole, LockKeyholeOpen, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Autosave, type SaveState } from './editor/autosave';
import { emptyDoc, isEmptyNote, toBody } from './editor/document';
import { fromMarkdown } from './editor/extensions';
import { NoteEditor } from './editor/NoteEditor';
import { dirOf, LangContext, translator, type Lang } from './i18n';
import * as platform from './platform';
import type { Folder, Library, NoteBody, NoteMeta, NoteStore } from './store/NoteStore';
import { buildExport, buildImport, buildSingleExport, exportName, type FullNote } from './transfer';
import { below, PopupMenu, type MenuState } from './ui/Menu';
import { EASE, moves, SLIDE, useExit } from './ui/motion';
import { NoteList } from './ui/NoteList';
import { usePhone, usePhoneScreen } from './ui/phone';
import { SearchDialog } from './ui/SearchDialog';
import { ShortcutsDialog } from './ui/ShortcutsDialog';
import { SettingsDialog, type LineSpacing, type Theme } from './ui/SettingsDialog';
import { Sidebar, type Dragged, type ListView } from './ui/Sidebar';
import { TagButton } from './ui/TagButton';
import { CodeDialog, UnlockDialog } from './ui/VaultDialogs';

/** Secure folders lock after this long without activity. */
const IDLE_LOCK = 5 * 60_000;

const setting = {
  get: (key: string) => localStorage.getItem(`ptakim.${key}`),
  set: (key: string, value: string) => localStorage.setItem(`ptakim.${key}`, value),
};

const isLocked = (error: unknown) => (error instanceof Error ? error.message : String(error)) === 'locked';

interface OpenNote { id: string; doc: JSONContent; fresh: boolean }

export function App({ store, initial }: { store: NoteStore; initial: Library }) {
  const [lang, setLang] = useState<Lang>(() => (setting.get('lang') === 'en' ? 'en' : 'he'));
  const [theme, setTheme] = useState<Theme>(() => (setting.get('theme') as Theme) ?? 'system');
  const t = useMemo(() => translator(lang), [lang]);
  const [lib, setLib] = useState(initial);
  const [note, setNote] = useState<OpenNote | null>(null);
  const [list, setList] = useState<ListView | null>({ list: 'all' });
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(JSON.parse(setting.get('expanded') ?? '[]')));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<'search' | 'settings' | 'shortcuts' | null>(null);
  const [source, setSource] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [unlocking, setUnlocking] = useState<((opened: boolean) => void) | null>(null);
  const [newCode, setNewCode] = useState<{ code: string; folder: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const phone = usePhone();
  /** A phone shows either the sidebar or what was opened from it. */
  const [side, setSide] = useState(true);
  const [backlinks, setBacklinks] = useState<string[]>([]);
  const editor = useRef<Editor | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [spacing, setSpacing] = useState<LineSpacing>(() => (setting.get('spacing') as LineSpacing) ?? 'normal');

  const now = useRef({ lib, t, note });
  now.current = { lib, t, note };

  // Titles, as note links in the editor see them.
  const titles = useMemo(() => {
    const listeners = new Set<() => void>();
    return { listeners, titleOf: (id: string) => {
      const n = now.current.lib.notes.find((x) => x.id === id && !x.deletedAt);
      return n ? n.title || now.current.t('untitled') : null;
    } };
  }, []);
  useEffect(() => titles.listeners.forEach((fn) => fn()), [lib, titles]);

  const autosave = useMemo(() => new Autosave(async (id, body) => {
    const updatedAt = await store.saveNote(id, body);
    setLib((l) => ({ ...l, notes: l.notes.map((n) => (n.id === id ? { ...n, updatedAt } : n)) }));
  }, setSaveState), [store]);

  const fail = useCallback((error: unknown) => {
    if (String(error) === 'no-passcode') return void platform.showError(now.current.t('noPasscode'));
    void platform.showError(`${now.current.t('actionFailed')}: ${error instanceof Error ? error.message : String(error)}`);
  }, []);
  const reload = useCallback(async () => {
    try { const next = await store.load(); now.current.lib = next; setLib(next); } catch (error) { fail(error); }
  }, [store, fail]);
  const waiting = useRef<Promise<boolean> | null>(null);
  /** Asks the user to open the secure folders. Resolves to false if they give up. */
  const unlock = useCallback((): Promise<boolean> => {
    waiting.current ??= new Promise<boolean>((resolve) => setUnlocking(() => resolve)).then(async (opened) => {
      waiting.current = null;
      setUnlocking(null);
      if (opened) await reload();
      return opened;
    });
    return waiting.current;
  }, [reload]);
  /** Runs a change in the store, then reloads the lists. Asks to unlock first if the change needs it. */
  const act = useCallback(async (change: () => Promise<unknown>): Promise<boolean> => {
    let done = false;
    try {
      try { await change(); done = true; } catch (error) {
        if (!isLocked(error)) throw error;
        if (await unlock()) { await change(); done = true; }
      }
    } catch (error) { fail(error); }
    await reload();
    return done;
  }, [reload, unlock, fail]);

  const reveal = (folderId: string | null) => setExpanded((old) => {
    const next = new Set(old);
    const { folders } = now.current.lib;
    for (let f = folders.find((x) => x.id === folderId); f; f = folders.find((x) => x.id === f!.parentId)) next.add(f.id);
    return next;
  });

  /** Deletes a note that was left with nothing in it, without a trip through the trash. */
  const discardEmpty = useCallback(async (id: string | undefined) => {
    const left = now.current.lib.notes.find((n) => n.id === id);
    if (!left || left.deletedAt || !(await autosave.flush())) return;
    const content = await store.noteContent(left.id);
    const saved = (await store.load()).notes.find((n) => n.id === left.id);
    if (!content || !saved || now.current.note?.id === left.id || !isEmptyNote(saved.title, JSON.parse(content))) return;
    await act(async () => { await store.trashNote(left.id); await store.purge(left.id); });
  }, [act, autosave, store]);

  const opening = useRef(0);
  const openNote = useCallback(async (id: string, fresh = false) => {
    const turn = ++opening.current;
    if (now.current.note?.id === id) { setSide(false); return setList(null); }
    const left = now.current.note?.id;
    try {
      await autosave.flush();
      const content = await store.noteContent(id);
      if (turn !== opening.current || content === null) return;
      const next = { id, doc: JSON.parse(content), fresh };
      now.current.note = next;
      setNote(next);
      setSide(false);
      setList(null);
      setSource(false);
      setting.set('last', id);
      reveal(now.current.lib.notes.find((n) => n.id === id)?.folderId ?? null);
      setTimeout(() => void discardEmpty(left).catch(fail));
    } catch (error) { fail(error); }
  }, [autosave, store, fail, discardEmpty]);
  /** Shows a list in place of the open note. */
  const leaveTo = async (view: ListView, toSide = true) => {
    opening.current++;
    const left = now.current.note?.id;
    const saved = await autosave.flush();
    setNote(null);
    setSide(toSide);
    setList(view);
    now.current.note = null;
    if (saved) await discardEmpty(left).catch(fail);
  };
  const openList = (view: ListView) => { void leaveTo(view, false).catch(fail); };
  const goBack = useRef(() => {});
  goBack.current = () => {
    if (side || dialog || menu || unlocking || newCode) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setSide(true);
    void autosave.flush();
    // What was open stays on its screen until that has slid away, unless something else is opened meanwhile.
    const turn = ++opening.current;
    setTimeout(() => { if (turn === opening.current) void leaveTo({ list: 'all' }).catch(fail); }, moves() ? SLIDE : 0);
  };
  const back = useCallback(() => goBack.current(), []);
  usePhoneScreen(phone, back);
  /** Before the window closes: an empty open note is removed, any other stays open. */
  const leaveEmpty = async () => {
    const open = now.current.lib.notes.find((n) => n.id === now.current.note?.id);
    if (!open || open.title.trim() || open.deletedAt) return;
    const content = await store.noteContent(open.id);
    if (content && isEmptyNote('', JSON.parse(content))) await leaveTo({ list: 'all' });
  };

  const newNote = useCallback(async (folderId: string | null) => {
    const id = crypto.randomUUID();
    if (!(await act(() => store.createNote({ id, folderId, ...toBody('', emptyDoc()) })))) return;
    await openNote(id, true);
    reveal(folderId);
  }, [act, openNote, store]);
  const newFolder = useCallback(async (parentId: string | null) => {
    const id = crypto.randomUUID();
    if (!(await act(() => store.createFolder(id, parentId, now.current.t('newFolder'))))) return;
    reveal(parentId);
    setRenaming(id);
  }, [act, store]);

  const closeIf = (gone: (n: NoteMeta) => boolean) => {
    const open = now.current.lib.notes.find((n) => n.id === now.current.note?.id);
    if (!open || !gone(open)) return;
    setNote(null);
    setSide(true);
    // On a phone the screen slides away empty, rather than turning into a list on its way out.
    setList(moves() ? null : { list: 'all' });
    if (moves()) setTimeout(() => { if (!now.current.note) setList((l) => l ?? { list: 'all' }); }, SLIDE);
  };
  const trashNote = async (id: string) => { await autosave.flush(); closeIf((n) => n.id === id); await act(() => store.trashNote(id)); };
  const trashFolder = async (id: string) => {
    if (now.current.lib.vault === 'locked' && inSecure(id) && !(await unlock())) return;
    await autosave.flush();
    const inside = (folderId: string | null): boolean => !!folderId && (folderId === id || inside(now.current.lib.folders.find((f) => f.id === folderId)?.parentId ?? null));
    closeIf((n) => inside(n.folderId));
    await act(() => store.trashFolder(id));
  };
  const purge = async (id: string | null, name: string) => {
    if (!id && now.current.lib.lockedInTrash && !(await unlock())) return;
    const question = id ? t('confirmPurge', { name }) : t('confirmEmpty');
    if (!(await platform.confirmDialog(question, t('deleteForever'), t('cancel')))) return;
    await autosave.flush();
    const open = now.current.lib.notes.find((n) => n.id === now.current.note?.id);
    if (open?.deletedAt && (!id || open.trashRoot === id)) { autosave.drop(open.id); setNote(null); setList({ list: 'trash' }); }
    await act(() => store.purge(id));
  };
  const inSecure = (folderId: string | null): boolean => {
    const f = now.current.lib.folders.find((x) => x.id === folderId);
    return !!f && (f.secure || inSecure(f.parentId));
  };
  const move = async (item: Dragged, folderId: string | null) => {
    const { folders, notes } = now.current.lib;
    // A secure folder takes its protection along, so only what is inside one loses it by moving out.
    const from = item.kind === 'note' ? notes.find((n) => n.id === item.id)?.folderId : folders.find((f) => f.id === item.id)?.parentId;
    const keeps = item.kind === 'folder' && folders.find((f) => f.id === item.id)?.secure;
    if (inSecure(from ?? null) && !inSecure(folderId) && !keeps && !(await platform.confirmDialog(t('confirmMoveOut'), t('moveAnyway'), t('cancel')))) return;
    await autosave.flush();
    await act(() => (item.kind === 'note' ? store.moveNote(item.id, folderId) : store.moveFolder(item.id, folderId)));
    if (folderId) setExpanded((s) => new Set(s).add(folderId));
  };

  // Secure folders
  const openSecure = async (folderId: string) => { if (await unlock()) setExpanded((s) => new Set(s).add(folderId)); };
  const lock = async () => {
    if (now.current.lib.vault !== 'open') return;
    // Unsaved edits need the key, so they are saved first. If that fails, everything stays open.
    if (now.current.lib.notes.find((n) => n.id === now.current.note?.id)?.secure) await leaveTo({ list: 'all' });
    if (!(await autosave.flush())) return platform.showError(t('saveFailed'));
    await act(() => store.vaultLock());
    if (dialog === 'search') setDialog(null);
  };
  const protect = async (f: Folder) => {
    await autosave.flush();
    if (now.current.lib.vault === 'none') {
      try { setNewCode({ code: await store.vaultSetup(), folder: f.id }); } catch (error) { fail(error); }
    } else if (await act(() => store.secureFolder(f.id, true))) setNotice(t(platform.isIOS ? 'nowSecurePhone' : 'nowSecure'));
  };
  /** After the code is saved, unlocks once to prove that it works, and only then encrypts. */
  const finishSetup = async (code: string, folderId: string | null) => {
    setNewCode(null);
    if (!folderId) await act(() => store.vaultUseCode(code));
    else if ((await unlock()) && (await act(() => store.secureFolder(folderId, true)))) setNotice(t(platform.isIOS ? 'nowSecurePhone' : 'nowSecure'));
  };
  const unprotect = async (f: Folder) => {
    if (!(await platform.confirmDialog(t('confirmRemoveSecurity', { name: f.name }), t('removeSecurity'), t('cancel')))) return;
    await autosave.flush();
    await act(() => store.secureFolder(f.id, false));
  };
  const replaceCode = async () => {
    setDialog(null);
    if (now.current.lib.vault === 'locked' && !(await unlock())) return;
    setNewCode({ code: await store.vaultNewCode(), folder: null });
  };

  const pathOf = (folderId: string | null): string => {
    const names: string[] = [];
    for (let f = lib.folders.find((x) => x.id === folderId); f; f = lib.folders.find((x) => x.id === f!.parentId)) names.unshift(f.name);
    return names.join(' / ');
  };

  // Import and export
  const full = async (meta: NoteMeta): Promise<FullNote> => {
    const doc: JSONContent = JSON.parse((await store.noteContent(meta.id)) ?? 'null') ?? emptyDoc();
    const relabel = (n: JSONContent): JSONContent => (n.type === 'noteLink'
      ? { ...n, attrs: { ...n.attrs, label: titles.titleOf(n.attrs?.id) ?? n.attrs?.label } }
      : n.content ? { ...n, content: n.content.map(relabel) } : n);
    return { meta, doc: relabel(doc) };
  };
  const exportNote = async (meta: NoteMeta) => {
    try {
      await autosave.flush();
      const data = await full(now.current.lib.notes.find((n) => n.id === meta.id) ?? meta);
      await platform.saveOne(exportName(data.meta.title, t('untitled')), (name) => buildSingleExport(data, name));
    } catch (error) { fail(error); }
  };
  const exportAll = async () => {
    try {
      await autosave.flush();
      const { folders, notes } = now.current.lib;
      // Exported files are readable by anyone, so secure folders are left out.
      const live = notes.filter((n) => !n.deletedAt && !n.secure);
      const data = buildExport(await Promise.all(live.map(full)), folders.filter((f) => !inSecure(f.id)), t('untitled'));
      const path = await platform.saveAll(`${t('exportFolder')} ${new Date().toLocaleDateString('sv')}`, data);
      if (path === null) return;
      const parts = [path && t('exportDone', { path }), now.current.lib.vault !== 'none' && t('exportSkipped')].filter(Boolean);
      if (parts.length) setNotice(parts.join(' '));
    } catch (error) { fail(error); }
  };
  const importNotes = async (folder: boolean) => {
    try {
      const files = await platform.pickMarkdown(folder);
      if (!files) return;
      const plan = await buildImport(files, platform.importImage);
      await act(async () => {
        for (const f of plan.folders) await store.createFolder(f.id, f.parentId, f.name);
        for (const n of plan.notes) await store.createNote(n);
      });
      setNotice(t('importDone', { n: plan.notes.length }));
    } catch (error) { fail(error); }
  };

  const quit = async () => {
    const saved = await autosave.flush();
    if (saved) await leaveEmpty().catch(console.error);
    if (saved || (await platform.confirmDialog(t('quitUnsaved'), t('quitAnyway'), t('cancel')))) await platform.quit();
  };
  /** Closing the window leaves the app running, so the shortcuts keep working from other apps. */
  const closeWindow = async () => {
    if (await autosave.flush()) { await leaveEmpty().catch(console.error); await platform.hideMain(); await lock(); }
    else await platform.showError(t('saveFailed'));
  };
  const openMeta = () => now.current.lib.notes.find((n) => n.id === now.current.note?.id && !n.deletedAt);
  const history = (kind: 'undo' | 'redo') => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) document.execCommand(kind);
    else editor.current?.chain().focus()[kind]().run();
  };
  const actions: Record<platform.MenuAction, () => void> = {
    newNote: () => { setDialog(null); void newNote(null); },
    newFolder: () => void newFolder(null),
    search: () => setDialog('search'),
    settings: () => setDialog('settings'),
    import: () => void importNotes(false),
    export: () => void exportAll(),
    undo: () => history('undo'),
    redo: () => history('redo'),
    quit: () => void quit(),
    favorite: () => { const n = openMeta(); if (n) void act(() => store.setFavorite(n.id, !n.favorite)); },
    markdown: () => { if (openMeta()) setSource((s) => !s); },
    closeWindow: () => void closeWindow(),
    shortcuts: () => setDialog('shortcuts'),
  };
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
    document.title = t('appName');
    setting.set('lang', lang);
    void platform.installMenu(t, (action) => latest.current[action]()).catch(console.error);
  }, [lang, t]);
  useEffect(() => {
    setting.set('theme', theme);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme; };
    apply();
    dark.addEventListener('change', apply);
    return () => dark.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => { setting.set('spacing', spacing); document.documentElement.dataset.spacing = spacing; }, [spacing]);
  useEffect(() => setting.set('expanded', JSON.stringify([...expanded])), [expanded]);
  useEffect(() => {
    if (platform.isMac) document.documentElement.dataset.native = '';
    platform.onCloseRequest(() => latest.current.closeWindow());
    platform.onGlobalShortcut((action) => latest.current[action]());
    const flush = () => void autosave.flush();
    // The Mac menu already handles these shortcuts in the app itself.
    const keys = (e: KeyboardEvent) => { if (!platform.isNative && (e.metaKey || e.ctrlKey) && e.code === 'KeyK') { e.preventDefault(); latest.current.search(); } };
    // iOS may stop the app at any time once it is out of sight, so save and lock right away.
    const hidden = () => { if (platform.isIOS && document.hidden) void autosave.flush().then(() => lockLatest.current()).catch(console.error); };
    document.addEventListener('visibilitychange', hidden);
    addEventListener('blur', flush);
    addEventListener('keydown', keys);
    return () => { document.removeEventListener('visibilitychange', hidden); removeEventListener('blur', flush); removeEventListener('keydown', keys); };
  }, [autosave]);
  const lockLatest = useRef(lock);
  lockLatest.current = lock;
  useEffect(() => {
    if (lib.vault !== 'open') return;
    // The clock keeps running while the Mac sleeps, so waking it late locks too.
    let last = Date.now();
    const active = () => { last = Date.now(); };
    const timer = setInterval(() => { if (Date.now() - last > IDLE_LOCK) { active(); void lockLatest.current(); } }, 5000);
    const events = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const;
    for (const e of events) addEventListener(e, active, { passive: true });
    return () => { clearInterval(timer); for (const e of events) removeEventListener(e, active); };
  }, [lib.vault]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    void (async () => {
      if (!initial.notes.length && !initial.folders.length) {
        const id = crypto.randomUUID();
        await act(() => store.createNote({ id, folderId: null, ...toBody(t('welcomeTitle'), fromMarkdown(t(phone ? 'welcomePhone' : 'welcome'))) }));
        return openNote(id);
      }
      const last = initial.notes.find((n) => n.id === setting.get('last') && !n.deletedAt);
      if (last && !phone) await openNote(last.id);
    })();
  }, []);
  useEffect(() => {
    setBacklinks([]);
    if (!note) return;
    let current = true;
    void store.backlinks(note.id).then((ids) => { if (current) setBacklinks(ids); }, console.error);
    return () => { current = false; };
  }, [note, store]);

  /** Touch has no dragging, so notes and folders are moved from their menu. */
  const moveMenu = (item: Dragged, at: { x: number; y: number }) => {
    const live = lib.folders.filter((f) => !f.deletedAt);
    const within = (id: string | null): boolean => !!id && (id === item.id || within(live.find((f) => f.id === id)?.parentId ?? null));
    const from = item.kind === 'note' ? lib.notes.find((n) => n.id === item.id)?.folderId : live.find((f) => f.id === item.id)?.parentId;
    const targets = live.filter((f) => f.id !== from && !(item.kind === 'folder' && within(f.id))).map((f) => ({ id: f.id, path: pathOf(f.id) }));
    targets.sort((a, b) => a.path.localeCompare(b.path, lang, { numeric: true }));
    setMenu({ ...at, items: [
      ...(from ? [{ label: t('moveToRoot'), icon: <FolderInput />, run: () => void move(item, null) }] : []),
      ...targets.map((f) => ({ id: f.id, label: f.path, icon: <FolderIcon />, run: () => void move(item, f.id) })),
    ] });
  };
  const canMove = (parentId: string | null, folderId?: string) => !!parentId || lib.folders.some((f) => !f.deletedAt && f.id !== folderId);
  const noteItems = (n: NoteMeta, at: { x: number; y: number }) => [
    { label: t(n.favorite ? 'removeFavorite' : 'addFavorite'), icon: <Star />, run: () => void act(() => store.setFavorite(n.id, !n.favorite)) },
    ...(canMove(n.folderId) ? [{ label: t('moveTo'), icon: <FolderInput />, run: () => moveMenu({ kind: 'note', id: n.id }, at) }] : []),
    { label: t('exportNote'), icon: <Download />, run: () => void exportNote(n) },
    { label: t('delete'), icon: <Trash2 />, danger: true, run: () => void trashNote(n.id) },
  ];
  const folderItems = (f: Folder, at: { x: number; y: number }) => [
    { label: t('newNote'), icon: <Plus />, run: () => void newNote(f.id) },
    { label: t('newSubfolder'), icon: <FolderPlus />, run: () => void newFolder(f.id) },
    { label: t('rename'), icon: <Pencil />, run: () => setRenaming(f.id) },
    ...(canMove(f.parentId, f.id) ? [{ label: t('moveTo'), icon: <FolderInput />, run: () => moveMenu({ kind: 'folder', id: f.id }, at) }] : []),
    ...(f.secure
      ? [...(lib.vault === 'open' ? [{ label: t('lockNow'), icon: <LockKeyhole />, run: () => void lock() }] : []),
        { label: t('removeSecurity'), icon: <LockKeyholeOpen />, run: () => void unprotect(f) }]
      : inSecure(f.parentId) ? [] : [{ label: t('secureThis'), icon: <LockKeyhole />, run: () => void protect(f) }]),
    { label: t('delete'), icon: <Trash2 />, danger: true, run: () => void trashFolder(f.id) },
  ];

  // Going from a list to a note, or from one note to another, stays on the same screen, so its content is pushed in instead.
  const scroll = useRef<HTMLDivElement>(null);
  const cameFromSide = useRef(side);
  useLayoutEffect(() => {
    const slid = cameFromSide.current;
    cameFromSide.current = side;
    if (side || slid || !moves()) return;
    scroll.current?.animate([{ transform: `translateX(${lang === 'he' ? -40 : 40}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: EASE });
  }, [note?.id, list, side]);
  useLayoutEffect(() => { if (moves()) scroll.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: 'ease-out' }); }, [source, lang]);

  const meta = note && lib.notes.find((n) => n.id === note.id);
  const path = meta ? pathOf(meta.folderId) : '';
  const linkOptions = useMemo(() => ({
    titleOf: titles.titleOf,
    onTitlesChange: (fn: () => void) => { titles.listeners.add(fn); return () => void titles.listeners.delete(fn); },
    open: (id: string) => void openNote(id),
    missingLabel: () => now.current.t('missingNote'),
  }), [titles, openNote]);

  return (
    <LangContext.Provider value={{ lang, t }}>
      <div className="app" data-side={side || undefined}>
        <Sidebar lib={lib} openId={note?.id ?? null} list={list} expanded={expanded}
          toggle={(id) => setExpanded((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; })}
          openNote={(id) => void openNote(id)} openList={openList} newNote={(f) => void newNote(f)} newFolder={(f) => void newFolder(f)}
          renaming={renaming} setRenaming={setRenaming} rename={(id, name) => void act(() => store.renameFolder(id, name))} move={(item, f) => void move(item, f)}
          unlock={(id) => void openSecure(id)} lock={() => void lock()}
          noteMenu={(n, at) => setMenu({ ...at, items: noteItems(n, at) })} folderMenu={(f, at) => setMenu({ ...at, items: folderItems(f, at) })} setMenu={setMenu}
          search={() => setDialog('search')} settings={() => setDialog('settings')} />
        <main>
          <header className="topbar" data-tauri-drag-region>
            {phone && <><button className="back" onClick={back}>{lang === 'he' ? <ChevronRight /> : <ChevronLeft />}{t('folders')}</button>{!meta && <span className="spacer" />}</>}
            {meta && (
              <>
                <nav className="crumbs" aria-label={t('noteLocation')}>
                  {path && <><bdi>{path}</bdi><span>/</span></>}<bdi className="current">{meta.title || t('untitled')}</bdi>
                </nav>
                <span className="save-state" data-state={saveState} role="status">{t(saveState === 'failed' ? 'saveFailed' : saveState)}</span>
                <span className="spacer" data-tauri-drag-region />
                <TagButton key={meta.id} tags={meta.tags} all={[...new Set(lib.notes.flatMap((n) => n.tags))]} editable={!meta.deletedAt}
                  change={(tags) => void act(() => store.setTags(meta.id, tags))} open={(tag) => openList({ list: 'tag', tag })} />
                {!meta.deletedAt && (
                  <>
                    <button className="icon" data-on={meta.favorite || undefined} aria-pressed={meta.favorite} aria-label={t(meta.favorite ? 'removeFavorite' : 'addFavorite')} title={t(meta.favorite ? 'removeFavorite' : 'addFavorite')}
                      onClick={() => void act(() => store.setFavorite(meta.id, !meta.favorite))}><Star className={meta.favorite ? 'filled' : ''} /></button>
                    <button className="icon" aria-label={t('more')} title={t('more')} onClick={(e) => { const at = below(e.currentTarget); setMenu({ ...at, items: [
                      { label: t(source ? 'viewEditor' : 'viewMarkdown'), icon: <FileText />, run: () => setSource(!source) }, ...noteItems(meta, at)] }); }}><Ellipsis /></button>
                  </>
                )}
              </>
            )}
          </header>
          <div ref={scroll} className="scroll">
            {meta?.deletedAt && (
              <div className="banner"><span>{t('inTrash')}</span>
                <button className="secondary" onClick={() => void act(() => store.restore(meta.trashRoot!))}>{t('restore')}</button>
              </div>
            )}
            {note && meta && (
              <NoteEditor key={`${note.id}-${lang}`} noteId={note.id} title={meta.title} doc={note.doc} editable={!meta.deletedAt} source={source} focusTitle={note.fresh}
                links={linkOptions} imageUrl={store.imageUrl}
                saveImage={async (file) => { try { return await store.saveImage(file, note.id); } catch (error) { void platform.showError(`${t('imageFailed')}: ${error}`); return null; } }}
                findNotes={(q) => lib.notes.filter((n) => !n.deletedAt && n.id !== note.id && n.title.toLowerCase().includes(q.toLowerCase())).slice(0, 8).map((n) => ({ id: n.id, title: n.title, path: pathOf(n.folderId) }))}
                createLinked={(title) => { const id = crypto.randomUUID(); void act(() => store.createNote({ id, folderId: meta.folderId, ...toBody(title, emptyDoc()) })); return id; }}
                onChange={(title, body: () => NoteBody) => {
                  autosave.schedule(note.id, body);
                  if (title !== meta.title) setLib((l) => ({ ...l, notes: l.notes.map((n) => (n.id === note.id ? { ...n, title } : n)) }));
                }}
                onEditor={(e) => { editor.current = e; }} bar={bar} />
            )}
            {note && backlinks.length > 0 && (
              <footer className="column backlinks"><h2>{t('linkedFrom')}</h2>
                {lib.notes.filter((n) => backlinks.includes(n.id)).map((n) => <button key={n.id} className="note-link" onClick={() => void openNote(n.id)}>{n.title || t('untitled')}</button>)}
              </footer>
            )}
            {!note && list && <NoteList lib={lib} view={list} pathOf={pathOf} open={(id) => void openNote(id)} restore={(id) => void act(() => store.restore(id))} unlock={() => void unlock()} purge={(id, name) => void purge(id, name)} />}
          </div>
          <div ref={setBar} className="bar-slot" />
        </main>
        {menu && <PopupMenu menu={menu} close={() => setMenu(null)} />}
        {dialog === 'search' && <SearchDialog store={store} notes={lib.notes} pathOf={pathOf} open={(id) => void openNote(id)} close={() => setDialog(null)} />}
        {dialog === 'shortcuts' && <ShortcutsDialog close={() => setDialog(null)} />}
        {dialog === 'settings' && (
          <SettingsDialog theme={theme} setTheme={setTheme} spacing={spacing} setSpacing={setSpacing} showShortcuts={() => setDialog('shortcuts')} newCode={lib.vault === 'none' ? null : () => void replaceCode()} close={() => setDialog(null)}
            setLang={async (l) => { await autosave.flush(); if (note) { const c = await store.noteContent(note.id); if (c) setNote({ ...note, doc: JSON.parse(c), fresh: false }); } setSource(false); setLang(l); }}
            importNotes={(f) => { setDialog(null); void importNotes(f); }} exportAll={() => { setDialog(null); void exportAll(); }} />
        )}
        {unlocking && <UnlockDialog store={store} done={unlocking} />}
        {newCode && <CodeDialog code={newCode.code} action={t(newCode.folder ? 'secureThis' : 'done')} confirm={() => void finishSetup(newCode.code, newCode.folder)} close={() => setNewCode(null)} />}
        {notice && <Notice text={notice} />}
      </div>
    </LangContext.Provider>
  );
}

function Notice({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref, 'notice');
  return <div ref={ref} className="notice" role="status"><bdi>{text}</bdi></div>;
}
