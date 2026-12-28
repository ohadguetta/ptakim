/** Everything the interface needs from storage. The Mac app, tests and a future website each implement it. */
export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  /** Set on the secure folder itself, not on folders inside it. */
  secure: boolean;
  deletedAt: number | null;
  /** The trash entry this belongs to: its own id, or the id of the folder it was trashed with. */
  trashRoot: string | null;
}

export interface NoteMeta {
  id: string;
  folderId: string | null;
  title: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  trashRoot: string | null;
  tags: string[];
  /** Encrypted, because it is inside a secure folder. */
  secure: boolean;
}

/** While the vault is locked, the contents of secure folders are left out. */
export interface Library {
  /** `none` means nothing is secured. */
  vault: 'none' | 'locked' | 'open';
  lockedInTrash: number;
  folders: Folder[];
  notes: NoteMeta[];
}

export interface NoteBody {
  title: string;
  /** The editor document as JSON text. This is the saved original. */
  content: string;
  /** Plain text for search, derived from the document. */
  text: string;
  /** Ids of linked notes, derived from the document. */
  links: string[];
}

export interface NewNote extends NoteBody {
  id: string;
  folderId: string | null;
  favorite?: boolean;
  tags?: string[];
}

export interface Hit {
  id: string;
  before: string;
  hit: string;
  after: string;
}

/** Changes that need an open vault fail with the message `locked`. */
export interface NoteStore {
  load(): Promise<Library>;
  noteContent(id: string): Promise<string | null>;
  createNote(note: NewNote): Promise<void>;
  saveNote(id: string, body: NoteBody): Promise<number>;
  moveNote(id: string, folderId: string | null): Promise<void>;
  setFavorite(id: string, on: boolean): Promise<void>;
  setTags(id: string, tags: string[]): Promise<void>;
  createFolder(id: string, parentId: string | null, name: string): Promise<void>;
  renameFolder(id: string, name: string): Promise<void>;
  moveFolder(id: string, parentId: string | null): Promise<void>;
  trashNote(id: string): Promise<void>;
  trashFolder(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  /** Deletes one trash entry for good, or everything in the trash. */
  purge(id: string | null): Promise<void>;
  search(query: string): Promise<Hit[]>;
  backlinks(id: string): Promise<string[]>;
  /** Stores an image and returns its name, used in documents as `image://name`. */
  saveImage(data: Blob, noteId: string): Promise<string>;
  imageUrl(name: string): string;
  /** Makes a new key and returns its recovery code. Works only while nothing is secured. */
  vaultSetup(): Promise<string>;
  /** Asks the user to confirm who they are. Fails with `cancelled` if they do not. */
  vaultUnlock(reason: string): Promise<void>;
  /** Fails with `wrong-code` if the code does not match. */
  vaultUnlockWithCode(code: string): Promise<void>;
  vaultLock(): Promise<void>;
  /** Suggests a recovery code. The current one keeps working until `vaultUseCode`. */
  vaultNewCode(): Promise<string>;
  vaultUseCode(code: string): Promise<void>;
  secureFolder(id: string, on: boolean): Promise<void>;
}
