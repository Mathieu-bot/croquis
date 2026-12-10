# Croquis

A free alternative to the paid tier of Excalidraw. It is built step by step towards the same features (folders, autosave, history, sharing, comments, live collaboration, presentations), with every drawing kept in **your own storage** (today a private GitHub repository; Google Drive is planned). No subscription, and nothing that exists only on your computer: wipe your system, sign in again, and every drawing is still there.

**Open the app:** https://mathieu-bot.github.io/croquis/ (Chromium-based browsers recommended)

The drawing editor is the open-source [Excalidraw](https://github.com/excalidraw/excalidraw) component (MIT license), embedded unchanged.

**To judge how far you can trust it, read [TRUST.md](TRUST.md).**

## What it does today

- A home screen with a preview of every drawing, newest first, grouped by recency, with accent-insensitive search (press `/`).
- Nested folders: create, rename, move, delete. A deleted drawing stays recoverable from the repository history.
- A full-screen editor with only a back button, the drawing's name and a save dot.
- Autosave about 2 seconds after each edit; every save is a commit.
- If a drawing changed elsewhere in the meantime (another device or tab), nothing is overwritten: your version is saved as a "(conflit …)" copy.
- Light and dark themes, shared by the home screen and the editor.

Planned, and specified before being built: one-click sign-in with Google or GitHub, Google Drive storage, French and English, offline editing, history, a synced library, share links, comments, shared folders, live collaboration with voice, presentations with PDF export, and AI with your own key. See [docs/00-product.md](docs/00-product.md) and [docs/07-roadmap.md](docs/07-roadmap.md).

## Setup today (once)

This manual setup is replaced by one-click sign-in in milestone M1.

1. **Create a private repository** for your drawings, for example `croquis-dessins`, with a README so it is not empty.
2. **Create a fine-grained access token** at https://github.com/settings/personal-access-tokens/new:
   - *Repository access* → **Only select repositories** → your drawings repository
   - *Permissions* → *Repository permissions* → **Contents: Read and write**
   - Pick an expiry (for example one year), then **Generate token**.
3. **Open the app** and enter your GitHub account, the repository name and the token.

The token stays in this browser only (`localStorage`) and can reach only the drawings repository. **Se déconnecter** (sign out) erases it. On a new computer, sign in again: your drawings are on GitHub. Read the known limits about the token in [docs/05-threats.md](docs/05-threats.md) before using a shared computer.

## Getting your drawings back without the app

```sh
git clone https://github.com/<your-account>/croquis-dessins
```

Each drawing is a plain `.excalidraw` JSON file, which any Excalidraw editor opens. Older versions are in `git log`.

## How it works

```
browser ── index.html + ES modules (no build) ──► esm.sh (editor + React, pinned versions)
   │
   ├─ home: listing (git tree) + dates (GraphQL) + previews (blobs read by sha)
   ├─ editor: autosave ──► one queue ──► GitHub contents API (write only if the sha still matches)
   └─ move / delete ──► one atomic commit on the listed base (rejected if the branch moved)
```

| Path | Role |
|---|---|
| [index.html](index.html) | page structure, styles, Content-Security-Policy |
| [src/main.js](src/main.js) | composition root: builds the adapters and wires the layers ([docs/06-architecture.md](docs/06-architecture.md)) |
| [src/app/](src/app) | save queue and autosave, drawings and folders, navigation; tested in [tests/app/](tests/app) on an in-memory fake storage |
| [src/ui/](src/ui) | screens: shell and login, home grid, dialogs, editor island |
| [src/adapters/editor.js](src/adapters/editor.js) | the embedded editor, loaded from esm.sh at pinned versions |
| [src/ports/storage.js](src/ports/storage.js), [src/adapters/github-storage.js](src/adapters/github-storage.js) | the storage contract, and its GitHub REST and GraphQL implementation |
| [src/domain/](src/domain) | pure rules (paths, listing, search, dates); tested in [tests/domain/](tests/domain) with examples and property tests |
| [docs/](docs) | product, decisions, requirements, data safety, assumptions, threats, architecture, roadmap, end-to-end checklist |

## Development

No build step and no runtime dependency: plain HTML and JavaScript modules.

```sh
python3 -m http.server 8137   # then open http://127.0.0.1:8137
npm install && npm test        # node --test, with fast-check for property tests (dev only)
npm run tools && npm run model  # TLA+ model of the save protocol (downloads TLC once; needs Java 11+)
npm run stamp                  # after changing src/: versions each module and stylesheet address in index.html (checked by npm test)
```

Before each merge, the scenario in [docs/e2e-checklist.md](docs/e2e-checklist.md) is replayed in a real browser.

## License

MIT, see [LICENSE](LICENSE).
