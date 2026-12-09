# Read-only source reference

The source project was inspected on its public `main` branch:

`https://github.com/LAA-8DESIGNER/script-manager`

The repository was treated as read-only. No branch, commit, issue, file, release, workflow, or repository setting was changed.

## Existing files inspected

- `script-manager/README.md` — current writing workspace, project storage, autosave, Find/Replace, attachment handling, FFmpeg cut/export and local-only behavior.
- `script-manager/public/index.html` — current Notepad editor structure and controls.
- `script-manager/public/app.js` — contenteditable editor behavior, formatting commands, search, Replace All, writer modes, draft save/recovery, and media interactions.
- `script-manager/public/style.css` — editor layout, toolbars, palettes, dialogs and theme behavior.
- `script-manager/server.js` — local Node.js HTTP API, safe file paths, atomic JSON writes, staging and file storage, and FFmpeg subprocess pattern.
- `android-app/mobile-server.js` and the Android bridge/config files — Android server adaptation and native runtime setup.

## How BOOK STUDIO uses that reference

BOOK STUDIO retains the current Notepad workflow and re-expresses it around a manuscript instead of a video clip: rich-text editing, formatting, undo/redo, a 216-colour palette plus custom HEX, Find with live highlights and matching-line suggestions, deliberate Replace All, autosave, server-side version history, chapter-level word counts and local media storage.

The new server uses a separate book/chapter data model and its own UI/API. The code is not a byte-for-byte copy of the old `app.js` or `server.js`; video-specific application logic was not carried into the book editor. FFmpeg remains the actual executable media engine for video trimming/re-encoding.
