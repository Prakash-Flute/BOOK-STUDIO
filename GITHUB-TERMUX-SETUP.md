# Publish BOOK STUDIO to GitHub and install a global Termux command

This setup creates a separate `BOOK-STUDIO` repository under the GitHub account authenticated by the token. It does not modify `LAA-8DESIGNER/script-manager`.

## One-time setup

1. Extract this complete `BOOK-STUDIO` folder into Termux-accessible storage.
2. Open Termux and enter the extracted folder, for example:

   ```bash
   cd /storage/emulated/0/Download/BOOK-STUDIO
   bash setup_github.sh
   ```

3. The script reuses `~/.config/ytdt/github_token` when available. Otherwise it asks for a GitHub Personal Access Token and stores it with private file permissions under `~/.config/book-studio/`.
4. The script detects the account from the token, asks whether the new repository should be public or private (private is the default), creates or updates `BOOK-STUDIO`, pushes the complete source, installs `$PREFIX/bin/book`, installs the `bookstudio` alias, checks Node.js/FFmpeg and requests Android shared-storage access.

The token needs permission to create a repository and push code. For a fine-grained PAT, allow repository creation if offered and grant **Contents: Read and write** to the target repository. A classic PAT typically needs `repo` scope for a private repository, or `public_repo` for a public repository plus permission to create repositories.

## Daily use

After the one-time setup, type either command from any Termux directory:

```bash
book
# or
bookstudio
```

The launcher checks GitHub for fast-forward updates before starting the local server. If an update fetch fails, it warns and starts the installed copy. Keep Termux running while BOOK STUDIO is open; open `http://127.0.0.1:8080` in Chrome.

## Important folder separation

- Application source clone: `~/BOOK-STUDIO`
- GitHub token/config: `~/.config/book-studio/`
- Your book data and media: `/storage/emulated/0/BOOK_STUDIO/`

Do not delete `/storage/emulated/0/BOOK_STUDIO/` when updating application code. It is the book-data directory, not the Git repository.
