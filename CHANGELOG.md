# Changelog

## 1.0.3 — Manuscript ordering and export integrity
- Automatically keep front matter before chapters and back matter after chapters, including migration of existing book section order.
- Preserve section order when a chapter is edited; reject invalid reorder requests that move front/back matter into the wrong section.
- Embed supported chapter pictures and front/back covers in real DOCX OOXML files, including per-section Word files uploaded to Drive. Keep the Google OAuth config directory/file restricted to the current Termux user.
- Rewrite local media URLs in standalone HTML exports so chapter images and covers load from the running local server.
- Align the mobile drawer offset and workspace heights with the compact phone header.

## 1.0.2 — Phone layout and publishing fixes
- Detect mobile devices by screen width and touch capability even if Chrome keeps a desktop-width layout viewport.
- Force a real contents drawer with explicit open/close and backdrop behavior on narrow devices.
- Force Preview into a centered, single-column page canvas on narrow devices so the manuscript page cannot collapse into a thin strip.
- Added the print document base URL so book images and local media resolve in the PDF print window.
- Kept front/back cover upload, preview, EPUB and PDF cover output. DOCX now embeds supported chapter images and both covers.
- Kept Google Drive OAuth account selection and direct-to-book-folder DOCX sync.
- Updated the Drive folder documentation: section Word files are saved directly inside `BOOK STUDIO/<Book name>/`. HTML export now rewrites local media paths to the running server origin.

## 1.0.1 — Mobile, covers and Google Drive
- Added an open/close mobile contents drawer with backdrop dismissal.
- Added front/back cover uploads and full-book preview/print/EPUB cover pages.
- Added Google OAuth account chooser and Google Drive v3 sync to `BOOK STUDIO/<Book name>/`.
- Added complete-manuscript and per-section editable DOCX files, plus separate cover image uploads.
- Added PDF to Export as a browser print-to-PDF workflow.
- Kept local books, media editing and the FFmpeg pipeline intact.


## 1.0.4 — 2026-12-08

### Fixed
- Save Book now commits the entire book manifest and all chapter metadata locally, and invokes Google Drive sync when an account is connected.
- Split view now renders the editor and preview simultaneously instead of hiding the preview. Preview share is adjustable from 30% to 80%, defaulting to 60%; on mobile the two panes stack vertically.
- Preview navigation now shows one page at a time and supports Previous/Next controls plus keyboard arrows. Page count reflects the currently generated preview, including covers where applicable.
- Print/PDF collects all rendered pages, regardless of which preview page is currently selected.
- Ctrl+S invokes the full Save Book action.


## 1.0.5
- Fixed Save Book to perform a whole-book local save and automatic Drive sync when connected.
- Added clear local-save versus Drive-sync status feedback.
- Fixed mobile split mode so preview sizing honours the adjustable 60% default.
- Fixed mobile preview pagination so only the current page is visible and previous/next navigation works.


## 1.0.6 — Android HTML-to-Word text-loss fix
- Fixed a reproducible DOCX export defect when Android Chrome contenteditable HTML contains an empty paragraph followed by a bare text node (for example `<p></p>manuscript text`).
- DOCX generation now compares parsed HTML text with the server's canonical saved chapter text and rebuilds the chapter body from canonical text if any words were dropped.
- When fallback is needed, chapter text is retained first and media attachments are retained after it rather than allowing a partial HTML parse to create a blank Word section.
- The same converter is used for individual section Word files and the complete manuscript uploaded to Google Drive.


## 1.0.7 — 2026-12-09
- Added automatic professional front matter and back matter placeholders to new books and safe first-open migration for existing books.
- Changed Split/Preview to paginate the complete manuscript and include front/back cover artwork.
- Added viewport-aware preview page fitting with 5% edge spacing and resize recalculation.
- Improved inline image/video sizing controls and retained native video playback controls.
- Persisted last book, chapter and workspace mode across hard refresh.
- Kept Word-first Drive publishing: complete manuscript DOCX plus individual DOCX for every section.


## v1.0.8 — GitHub publishing and global Termux command

- Added `setup_github.sh` to create or update a separate `BOOK-STUDIO` repository under the GitHub account authenticated by the user's token. Repository visibility is chosen during setup and defaults to private.
- Added a YTDT-style global `book` launcher and `bookstudio` alias under `$PREFIX/bin`.
- The launcher checks GitHub for fast-forward updates and starts the installed local clone, continuing with the installed copy if an update fetch fails.
- Kept application source under `~/BOOK-STUDIO`, private GitHub configuration under `~/.config/book-studio/`, and book data under `/storage/emulated/0/BOOK_STUDIO/` to prevent code/data collisions.
- The existing `LAA-8DESIGNER/script-manager` repository is not modified.

## 1.0.9 — Google Drive book restore

- Browse folders stored under `Google Drive/BOOK STUDIO` after granting full Drive access.
- Import existing Word sections and embedded images into the local book editor.
- Remember Drive folder and DOCX file IDs so Save Book updates the same remote files and folder.
- Sync removes only previously imported section DOCX files that were deleted from the local book.
- Require reconnect after the previous limited `drive.file` OAuth grant.
