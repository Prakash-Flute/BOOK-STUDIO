# BOOK STUDIO

**A local-first book-writing, manuscript editing and publishing workspace for Android/Termux.**

This is a new, independent package inspired by the writing workflow in `LAA-8DESIGNER/script-manager`. The GitHub repository is used as a read-only reference; this package does not modify it.

## What is included

- Book library with create/open/trash actions.
- Front matter, chapters and back matter sections.
- Rich-text manuscript editor with headings, bold, italic, underline, strike-through, paragraph alignment, lists, links, tables, undo/redo, text colour, highlight, Find and Replace All.
- Chapter autosave, recovery from server-backed files, rolling version history with restore, chapter word/character counts and writing progress.
- Research notes stored separately from the manuscript.
- Live paginated A5/A4/Letter preview, Editor/Split/Preview workspace modes and browser Print/Save as PDF.
- Insert images and videos at the cursor, paste images, or drag media into a chapter.
- Per-image controls for width, alignment, crop-to-frame preview, caption, replacement and removal.
- Embedded video controls and an FFmpeg cutter that can trim, resize, remove audio, or fast-copy a segment. The original media remains in the book.
- Local HTML, TXT, EPUB and DOCX exports, plus a complete ZIP book backup. EPUB includes media assets in its package; video playback support depends on the reader app.
- Project data remains on the device by default. Google Drive is an optional, explicitly configured cloud backup; no Google account is needed for local writing or export.

## Requirements

- Android + Termux
- Node.js (`pkg install nodejs-lts`)
- FFmpeg for video editing (`pkg install ffmpeg`)
- Optional: `ffprobe` is useful for media inspection, but basic editing does not require it.

## Install and run

1. Extract the ZIP into a folder in Termux-accessible storage.
2. Run storage permission setup once:

   ```bash
   termux-setup-storage
   ```

3. Install dependencies:

   ```bash
   bash termux_packages.sh
   ```

4. Start BOOK STUDIO:

   ```bash
   bash start.sh
   ```

5. Open this address in Chrome:

   `http://127.0.0.1:8080`

Keep Termux running while using the application. Stop with `Ctrl+C`.

If port 8080 is busy:

```bash
PORT=8181 bash start.sh
```

Then open `http://127.0.0.1:8181`.

## Storage layout

Default location:

`/storage/emulated/0/BOOK_STUDIO`

```text
BOOK_STUDIO/
├── <Book UUID>/
│   ├── book.json
│   ├── Chapters/
│   │   └── <Chapter UUID>/
│   │       ├── chapter.json
│   │       ├── content.html
│   │       └── content.txt
│   ├── Media/
│   ├── Notes/
│   │   └── notes.json
│   ├── History/
│   │   └── <Chapter UUID>/
│   └── Exports/
└── _TRASH/
```

Each book is self-contained. Deleting a book moves it to `_TRASH` instead of immediately erasing it. Back up this folder regularly.

To use a different storage location:

```bash
BOOK_STUDIO_HOME="$HOME/BOOK_STUDIO" bash start.sh
```

## Media editing

Insert an image or video into a chapter, then tap it in the editor to open its media inspector. Images support display width, alignment, caption, replacement and removal. Videos support the same layout controls and an FFmpeg trim panel.

The cutter uses FFmpeg arguments directly (no shell command interpolation). Precise mode re-encodes H.264/AAC for reliable editing; Fast mode stream-copies when no resize or mute operation is selected and may align cuts to nearby keyframes. The source media is preserved.

## Google Drive backup

BOOK STUDIO has a local Google OAuth 2.0 integration. Open **Drive** in the top bar or **Drive settings** inside Book settings, enter your OAuth Web application Client ID, Client Secret and redirect URI, then choose **Google account**. The default redirect URI is `http://127.0.0.1:8080/api/drive/oauth/callback` (adjust the port if the server uses another port). Google requires the redirect URI to exactly match an authorized URI on the OAuth client. Add that exact URI to the OAuth client in Google Cloud Console and enable the Google Drive API.

The OAuth flow opens Google's account chooser (`select_account`) and requests full Google Drive access plus OpenID email, so it can discover and download older Word manuscripts and update the same Drive folder. It does not request your Google password. Google grants this OAuth scope at Drive-account level; BOOK STUDIO's built-in browser limits its listing to `Google Drive/BOOK STUDIO`, but the token itself is not folder-scoped. Existing connections made with the older `drive.file` permission must reconnect and approve the new permission before existing folders can be browsed. Google classifies `drive` as a restricted scope; depending on OAuth consent-screen publishing status, Google may show an unverified-app warning, require test-user enrollment, and require verification for production use. BOOK STUDIO stores the OAuth client secret and refresh token in a private config file under the Termux home directory (`~/.config/book-studio/google-drive.json`, mode 600), outside the shared book folder. It never returns the secret or tokens to the browser. The server binds to loopback by default; do not expose it to a network.

Choose **Sync this book** in Book settings or **Sync current book** in Drive settings. The sync structure is:

```text
Google Drive/
└── BOOK STUDIO/
    └── <BOOK NAME>/
        ├── Complete Manuscript.docx
        ├── 01 - Chapter title.docx
        ├── 02 - Chapter title.docx
        ├── <front-cover-image> (when set)
        └── <back-cover-image> (when set)
```

Existing app-created files with the same names are updated rather than duplicated. Word files are real editable DOCX packages generated locally. The complete manuscript embeds front/back covers and supported chapter raster images; cover originals are also uploaded as separate media assets. Each sync includes all manuscript sections (front matter, chapters and back matter). Individual section DOCX files are stored directly inside the book folder.

## Covers and mobile layout

Open **Book settings** to upload separate front and back cover images. Both are stored with the book, displayed on the library cover (front) and included as cover pages in full-book Preview, PDF print output and EPUB. On phones, the contents sidebar is a drawer: tap the three-line button to open or close it, or tap the dimmed backdrop to dismiss. Mobile Preview uses a centered single-page canvas sized to the device rather than a desktop two-page grid. Device detection checks physical screen width as well as the browser layout viewport.

## Export notes

- **EPUB:** packaged XHTML chapters, navigation, CSS, front/back cover pages and the book's uploaded media. Some readers do not play embedded video. EPUB and ZIP packaging are capped at 256 MB of media per archive to protect mobile memory.
- **DOCX:** a real editable OOXML Word manuscript with title/author, chapter headings, paragraphs, page breaks, front/back cover images, and supported local raster images embedded inside the document. It preserves the manuscript text and basic heading/paragraph structure, but not every editor style, colour, table layout or video playback control. Video elements become a clear attachment note; the original video remains in the local book media folder and can be edited with FFmpeg.
- **HTML:** retains rich chapter HTML and references the running local server for media URLs. Keep BOOK STUDIO running and retain the original book folder for embedded media to continue loading.
- **TXT:** plain text chapter output.
- **PDF:** open Preview and use Print / PDF. In Android Chrome select Save as PDF in the print dialog.

## Verification

Run:

```bash
bash verify.sh
```

This checks JavaScript syntax. It does not replace testing the app on the target Android version. The server binds to `127.0.0.1` by default and should not be exposed to a public network without adding authentication and a security review.

## Repository relationship

The existing `LAA-8DESIGNER/script-manager` repository remains unchanged. Its current local writing-editor workflow was the reference for this project: rich-text editing, find/replace, local autosave, media stored inside the project, and FFmpeg-based cutting. See `REPO-REFERENCE.md` for the inspected source files and the exact reuse boundary. BOOK STUDIO has its own book/chapter server and UI; it is not a branch push or an in-place repository modification.


## Version 1.0.4 — Save, split preview and page navigation

- **Save Book** now explicitly commits the current chapter and every chapter manifest to local storage, recalculates the book word count and saved timestamp, and then synchronizes the complete manuscript to Google Drive when an account is connected. It reports a local-save success separately if Drive sync fails.
- Split view now displays editor and preview together. On desktop, preview defaults to **60% of the workspace**; on phones, split view stacks the editor above the preview with the same adjustable percentage controlling the vertical share. The percentage is adjustable from 30% to 80% and remembered on the device.
- Preview displays one paginated page at a time with working Previous and Next page buttons, a `Page X of Y` indicator, disabled boundary buttons and left/right keyboard navigation. Print/PDF still includes every page, not only the visible page.
- Mobile split sizing no longer forces the workspace into a single row when Chrome is using a desktop-style viewport.

Press **Save Book** to save locally and sync to Drive if connected. `Ctrl+S` uses the same whole-book save action.


## Version 1.0.5 — Save Book and split-preview correction

- Save Book now saves every chapter and the book manifest to local storage, then automatically syncs the complete Word manuscript and per-section Word documents to Google Drive when connected.
- The save status distinguishes local success from Drive sync failure; a Drive failure does not discard the local save.
- Split mode uses an adjustable preview share (30–80%, default 60%), including narrow Android devices and Chrome Desktop Site mode.
- Paginated Preview displays one page at a time with functional Previous/Next controls; printing still includes every page.


## Version 1.0.6 — Google Drive Word text fix

The DOCX and Google Drive exporters now validate the parsed manuscript body against the saved chapter text. Android Chrome may create an empty paragraph followed by a bare text node; older builds could export the chapter heading while silently dropping that text. Version 1.0.6 rebuilds the affected chapter body from the canonical saved text and retains embedded media attachments. Reinstall this package and press **Save Book** to update the existing `Complete Manuscript.docx` and per-section `.docx` files in the connected Drive folder.


## v1.0.7 — manuscript media, page fit and book structure

- New books now include editable blank front matter and back matter sections: Front Cover, Title Page, Copyright & Disclaimer, Dedication, Preface, Table of Contents, Acknowledgements, About the Author, References and Last Cover. The author only needs to add chapters.
- Existing books are upgraded safely on first open by adding only missing standard sections; existing chapter text and media are retained.
- Split and Preview now paginate the entire manuscript, including front/back cover artwork, instead of previewing only the active chapter.
- The active preview page is fitted to the available viewport with approximately 5% breathing room on each edge, using the selected page ratio. It re-fits on device resize.
- Images and videos remain inline in the manuscript. Select media to adjust width, alignment, image fit and caption. Videos retain native play/pause/seek controls and inline playback.
- The last open book, chapter and workspace mode are restored after a hard refresh.
- Google Drive sync continues to produce a complete manuscript DOCX and one DOCX for every front-matter page, chapter and back-matter page.

Run `npm run check` and `bash verify.sh` before starting.

## Install a global Termux command and publish to GitHub

For a YTDT-style global launcher, run the one-time publisher/installer:

```bash
bash setup_github.sh
```

It uses the GitHub token at `~/.config/ytdt/github_token` when available, or securely prompts for a token. It creates a separate `BOOK-STUDIO` repository under the account authenticated by that token, asks for public/private visibility (private by default), pushes the app, installs the global `book` command and `bookstudio` alias, and verifies the server. It never edits `LAA-8DESIGNER/script-manager`.

After setup, start BOOK STUDIO from any directory with:

```bash
book
```

The launcher checks GitHub for fast-forward updates and then starts the server. Source code is stored under `~/BOOK-STUDIO`; book data stays in `/storage/emulated/0/BOOK_STUDIO/`. Never delete the latter when updating the application.

See [GITHUB-TERMUX-SETUP.md](GITHUB-TERMUX-SETUP.md) for token permissions and full setup details.


## Version 1.0.9 — restore existing Google Drive books

- The library now lists Word manuscript folders already stored under `Google Drive/BOOK STUDIO`.
- Select **Open from Drive** to download individual numbered DOCX sections into the local editor, retaining section text and embedded raster images supported by DOCX.
- Imported books retain their original Drive folder and file IDs. Saving or syncing edits updates the same Drive folder and the original Word files instead of creating a second book folder.
- Existing Google connections using the old `drive.file` scope must reconnect and approve full Drive read/write access. This OAuth scope is account-wide even though BOOK STUDIO only presents the `BOOK STUDIO` folder in its library browser.
- Drive import reads DOCX files up to 120 MB each and 300 MB total per book; it does not import Google Docs, PDFs or other non-DOCX content as editable chapters.
