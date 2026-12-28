import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { NoteStore } from './NoteStore';

export async function createTauriStore(): Promise<NoteStore> {
  return {
    load: () => invoke('load'),
    noteContent: (id) => invoke('note_content', { id }),
    createNote: (note) => invoke('create_note', { note }),
    saveNote: (id, body) => invoke('save_note', { id, body }),
    moveNote: (id, folderId) => invoke('move_note', { id, folderId }),
    setFavorite: (id, on) => invoke('set_favorite', { id, on }),
    setTags: (id, tags) => invoke('set_tags', { id, tags }),
    createFolder: (id, parentId, name) => invoke('create_folder', { id, parentId, name }),
    renameFolder: (id, name) => invoke('rename_folder', { id, name }),
    moveFolder: (id, parentId) => invoke('move_folder', { id, parentId }),
    trashNote: (id) => invoke('trash_note', { id }),
    trashFolder: (id) => invoke('trash_folder', { id }),
    restore: (id) => invoke('restore', { id }),
    purge: (id) => invoke('purge', { id }),
    search: (query) => invoke('search', { query }),
    backlinks: (id) => invoke('backlinks', { id }),
    saveImage: async (data, noteId) =>
      invoke('save_image', new Uint8Array(await data.arrayBuffer()), { headers: { 'x-ext': extension(data.type), 'x-note': noteId } }),
    imageUrl: (name) => convertFileSrc(name, 'ptakim-image'),
    vaultSetup: () => invoke('vault_setup'),
    vaultUnlock: (reason) => invoke('vault_unlock', { reason }),
    vaultUnlockWithCode: (code) => invoke('vault_unlock_with_code', { code }),
    vaultLock: () => invoke('vault_lock'),
    vaultNewCode: () => invoke('vault_new_code'),
    vaultUseCode: (code) => invoke('vault_use_code', { code }),
    secureFolder: (id, on) => invoke('secure_folder', { id, on }),
  };
}

export function extension(mime: string): string {
  const sub = mime.split('/')[1]?.split(';')[0] ?? '';
  return sub === 'jpeg' ? 'jpg' : sub === 'svg+xml' ? 'svg' : sub;
}
