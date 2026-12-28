/** The only place, besides store/tauriStore, that talks to the native shell. */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Menu, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, message, open, save } from '@tauri-apps/plugin-dialog';
import type { Translate } from './i18n';

export const isNative = isTauri();

export type MenuAction = 'newNote' | 'newFolder' | 'search' | 'settings' | 'import' | 'export' | 'undo' | 'redo' | 'quit' | 'favorite' | 'markdown' | 'closeWindow' | 'shortcuts';

export interface ImportedFile { path: string; content: string; dir: string }
export interface Export {
  files: { path: string; content: string }[];
  images: { path: string; name: string }[];
  dirs: string[];
}

export async function confirmDialog(text: string, ok: string, cancel: string): Promise<boolean> {
  return isNative ? ask(text, { kind: 'warning', okLabel: ok, cancelLabel: cancel }) : window.confirm(text);
}

export async function showError(text: string): Promise<void> {
  console.error(text);
  if (isNative) await message(text, { kind: 'error' });
}

export async function openUrl(url: string): Promise<void> {
  if (isNative) await invoke('open_url', { url });
  else if (/^(https?:|mailto:)/i.test(url)) window.open(url, '_blank', 'noopener');
}

/** Lets the user pick Markdown files, or a folder of them. Returns null if they cancel. */
export async function pickMarkdown(folder: boolean): Promise<ImportedFile[] | null> {
  if (!isNative) return null;
  const picked = await open(folder ? { directory: true } : { multiple: true, filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] });
  if (!picked) return null;
  return invoke('read_markdown', { paths: Array.isArray(picked) ? picked : [picked] });
}

export const importImage = (dir: string, path: string): Promise<string | null> =>
  isNative ? invoke('import_image', { dir, path }) : Promise.resolve(null);

/** Asks where to save one note. `build` receives the chosen file name. */
export async function saveOne(defaultName: string, build: (fileName: string) => Export): Promise<void> {
  if (!isNative) return download(defaultName, build(defaultName).files[0].content);
  const path = await save({ defaultPath: defaultName, filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (!path) return;
  const cut = path.lastIndexOf('/');
  await invoke('write_markdown', { dir: path.slice(0, cut) || '/', newFolder: null, ...build(path.slice(cut + 1)) });
}

/** Asks for a folder and writes the export into a new folder inside it. Returns the new folder's path. */
export async function saveAll(folderName: string, data: Export): Promise<string | null> {
  if (!isNative) return null;
  const dir = await open({ directory: true });
  return dir ? invoke('write_markdown', { dir, newFolder: folderName, ...data }) : null;
}

function download(name: string, content: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function quit(): Promise<void> {
  await invoke('quit');
}

/** Runs `handler` when the window's close button is used, in place of closing at once. */
export function onCloseRequest(handler: () => void): void {
  if (isNative) void getCurrentWindow().onCloseRequested((event) => { event.preventDefault(); handler(); });
}

export const hideMain = (): Promise<void> => (isNative ? invoke('hide_main') : Promise.resolve());
export const failedShortcuts = (): Promise<string[]> => (isNative ? invoke('failed_shortcuts') : Promise.resolve([]));

/** Shortcuts pressed in any app. They are registered in shell.rs. */
export function onGlobalShortcut(run: (action: MenuAction) => void): void {
  if (isNative) void listen<MenuAction>('global-shortcut', (e) => run(e.payload));
}

/** The menu also works while the window is closed, so show it before running a command there. */
async function fromMenu(action: MenuAction, run: (action: MenuAction) => void): Promise<void> {
  if (action !== 'closeWindow' && action !== 'quit') await invoke('open_main');
  run(action);
}

export async function installMenu(t: Translate, run: (action: MenuAction) => void): Promise<void> {
  if (!isNative) return;
  const item = (action: MenuAction, text: string, accelerator?: string) =>
    MenuItem.new({ id: action, text, accelerator, action: () => void fromMenu(action, run).catch(console.error) });
  const std = (kind: 'Separator' | 'Cut' | 'Copy' | 'Paste' | 'SelectAll' | 'Hide' | 'HideOthers' | 'ShowAll' | 'Minimize' | 'Fullscreen', text?: string) =>
    PredefinedMenuItem.new({ item: kind, text });
  const sub = async (text: string, items: Promise<MenuItem | PredefinedMenuItem>[]) => Submenu.new({ text, items: await Promise.all(items) });
  const menu = await Menu.new({
    items: await Promise.all([
      sub(t('appName'), [
        item('settings', t('settings') + '…', 'Cmd+,'), item('shortcuts', t('shortcuts'), 'Cmd+/'), std('Separator'),
        std('Hide', t('menuHide')), std('HideOthers', t('menuHideOthers')), std('ShowAll', t('menuShowAll')), std('Separator'),
        item('quit', t('menuQuit'), 'Cmd+Q'),
      ]),
      sub(t('menuFile'), [
        item('newNote', t('newNote'), 'Cmd+N'), item('newFolder', t('newFolder'), 'Cmd+Shift+N'), std('Separator'),
        item('import', t('importFiles') + '…'), item('export', t('exportAll') + '…'), std('Separator'),
        item('favorite', t('toggleFavorite'), 'Cmd+D'), item('markdown', t('toggleMarkdown'), 'Cmd+Shift+M'), std('Separator'),
        item('closeWindow', t('closeWindow'), 'Cmd+W'),
      ]),
      sub(t('menuEdit'), [
        // Custom items: the system's own undo does not know the editor's history.
        item('undo', t('undo'), 'Cmd+Z'), item('redo', t('redo'), 'Cmd+Shift+Z'), std('Separator'),
        std('Cut', t('cut')), std('Copy', t('copy')), std('Paste', t('paste')), std('SelectAll', t('selectAll')), std('Separator'),
        item('search', t('search'), 'Cmd+K'),
      ]),
      sub(t('menuWindow'), [std('Minimize', t('menuMinimize')), std('Fullscreen', t('menuFullscreen'))]),
    ]),
  });
  await menu.setAsAppMenu();
}
