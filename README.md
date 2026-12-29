# פתקים / Notes

A Notion-style notes app for the Mac, in Hebrew and English. Tauri 2, React, TipTap and SQLite.

![A Hebrew note with tasks and a table, laid out right to left](docs/hebrew.png)

- Folders, tags, favorites, search, and links between notes
- `/` menu, formatting toolbar, tables, resizable images, and Markdown in and out
- Each paragraph finds its own direction, so Hebrew and English mix in one note
- Secure folders, encrypted and opened with Touch ID
- Light, warm and dark themes

Notes stay on the Mac. There is no account, server or sync.

## Screenshots
| English, light | Dark, with text colors |
| --- | --- |
| ![The same layout in English, left to right](docs/english.png) | ![Dark theme with the color panel open](docs/dark.png) |

![A locked secure folder asking for Touch ID or the Mac password](docs/secure.png)

## Build it
Needs macOS 13 or later, Node 24, Rust, and Apple's command line tools (`xcode-select --install`).

```bash
npm install
npm run tauri build
```

Then copy `Ptakim.app` from `src-tauri/target/release/bundle/macos` to Applications. The build is not signed by an Apple developer account, so it is meant for the Mac that built it.

## iPhone
The same code also targets iPhone, with a layout for small screens and Face ID for secure folders. Notes are not synced between devices. It has been tested in the iOS 26 simulator, not yet on a real iPhone.

You need Xcode, CocoaPods, and Rust from [rustup](https://rustup.rs) with the iOS targets. If Homebrew's Rust is also installed, put `~/.cargo/bin` first in `PATH`.

1. `npm run ios:setup` creates the Xcode project in `src-tauri/gen/apple`, with the app icon.
2. `npm run tauri ios dev` runs it in the simulator.
3. For a real iPhone, open the project with `npm run tauri ios dev -- --open`, and choose your team under Signing & Capabilities.

The simulator cannot tie a key to Face ID, so there the app asks for Face ID separately. On a device, the Secure Enclave enforces it.

## Commands
| Command | What it does |
| --- | --- |
| `npm install` | Install packages |
| `npm run tauri dev` | Run the Mac app while developing |
| `npm run dev` | Run only the interface in a browser. Notes are kept in memory and lost on reload |
| `npm test` | Test the editor, Markdown and import/export |
| `npm run test:rust` | Test the database and file handling |
| `npm run tauri build` | Build `src-tauri/target/release/bundle/macos/Ptakim.app` |

## Where notes are kept
`~/Library/Application Support/app.ptakim.notes`: `notes.db`, `images/`, and `backups/` (a copy made before each schema change).

## Secure folders
A random key encrypts titles, text, tags, links and images (XChaCha20-Poly1305). The key is stored twice, wrapped by a Secure Enclave key that needs Touch ID or the Mac password, and by the recovery code. It is in memory only while the folders are open. Without both, the notes cannot be recovered. Dates, favorites and the name of the secure folder itself are not encrypted. Securing a folder also removes its notes from the older files in `backups/`.

## Layout
- `src/store`: `NoteStore` is the only way the interface reaches data. `tauriStore` uses SQLite; `memoryStore` is for the browser and tests. A website would add its own.
- `src/editor`: what a document can contain, text direction, note links, menus, autosave.
- `src/ui`, `src/App.tsx`: sidebar, lists, search, settings.
- `src/transfer.ts`: Markdown import and export.
- `src/platform.ts`: native menus, dialogs and quitting.
- `src-tauri/src/shell.rs`: running in the background, and the shortcuts that work from any app.
- `src-tauri/src/vault.rs`, `src-tauri/swift/enclave.swift`: encryption and Touch ID.
- `src-tauri/src/db.rs`: schema and queries. Add new entries to `MIGRATIONS`; never edit a released one.

The document's JSON is the saved original. Markdown is produced from it, and leaves out what Markdown cannot express: colors, sizes, fonts, alignment, line spacing, image widths and directions set by hand.

## License
[MIT](LICENSE)
