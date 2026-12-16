<div align="center">

<h1>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
  <img src="docs/images/logo-light.svg" alt="Skizz" width="288">
</picture>
</h1>

**Your Excalidraw drawings, organized, saved and yours.**<br>
Folders, previews, autosave, history and trash in your own private storage, plus end-to-end encrypted share links, comments and shared folders. Free.

[**▶ Open Skizz**](https://skizz.pages.dev/) · [Can I trust it?](TRUST.md) · [Roadmap](docs/07-roadmap.md)

![MIT license](https://img.shields.io/badge/license-MIT-6965db) ![No build step](https://img.shields.io/badge/build-none-2f9e44) ![No subscription](https://img.shields.io/badge/price-free-f59f00) ![Your storage](https://img.shields.io/badge/data-your%20repository-1971c2)

<img src="docs/images/tour.webp" alt="A tour of Skizz: the drawings with their previews, the editor, a drawing's history, recently deleted items and the dark theme" width="900">

</div>

A free alternative to the paid tier of Excalidraw. It is built step by step towards the same features (folders, autosave, history, sharing, comments, live collaboration, presentations), with every drawing kept in **your own storage** (today a private GitHub repository; Google Drive is planned). No subscription, and nothing that exists only on your computer: wipe your system, sign in again, and every drawing is still there.

The drawing editor is the open-source [Excalidraw](https://github.com/excalidraw/excalidraw) component (MIT license), embedded unchanged.

**To judge how far you can trust it, read [TRUST.md](TRUST.md).**

## A look inside

| | |
|:---:|:---:|
| <img src="docs/images/light.webp" alt="Home screen with a preview of every drawing, folders in the sidebar"> | <img src="docs/images/dark.webp" alt="The same home screen in the dark theme"> |
| **Every drawing at a glance**, in folders, newest first | **Light or dark**, the editor follows |
| <img src="docs/images/history.webp" alt="History of a drawing: a preview of the picked version above the list of versions"> | <img src="docs/images/trash.webp" alt="Recently deleted: a folder and a drawing, each with a restore button"> |
| **Every version kept**, restore any of them | **Deleted by mistake?** Bring it back |

## What it does today

- One-click sign-in with GitHub. Skizz finds or creates your private drawings repository: nothing to type, no token to paste.
- A home screen with a preview of every drawing, newest first, grouped by recency, with accent-insensitive search (press `/`).
- Nested folders: create, rename, move, delete.
- Nothing is lost: unsaved edits wait on the device if a tab closes or the network drops; every drawing has its history; deleted items can be restored.
- Your shape library follows you on every device, and shapes picked in Excalidraw's public catalog are added to it.
- Works offline: open, draw and create drawings without a network; they are sent when it comes back, never overwriting.
- A full-screen editor with a back button, the drawing's name, a save dot, a Share button and, on a drawing shared with comments, its comments.
- Autosave about 2 seconds after each edit; every save is a commit.
- If a drawing changed elsewhere in the meantime (another device or tab), nothing is overwritten: your version is saved as a "(conflit …)" copy.
- The editor in every language it offers; Skizz's own screens in French and English.
- Light and dark themes, shared by the home screen and the editor.
- Share links, read-only or editable, with no account needed to open them. Edits made through a link reach your repository the next time your app is open, and both versions are kept on conflict. Revoke at any time. The key stays after the `#`, so our server never receives it.
- Comments as threads pinned on a shared drawing: replies, resolve and reopen. A guest picks the name others see; a GitHub sign-in shows a verified mark. Each link says who may comment: nobody, anyone with it, or signed-in people only. React to any message with an emoji. Type @ to mention someone who wrote on the drawing: it highlights the name and flags the card for them (no e-mails). The owner deletes any comment or thread, and home shows how many threads are open on each shared drawing. You can also comment on your own drawings with no link: those notes are private to you.
- An AI assistant (diagram, slides, clear sheets and summary from your own notes), with your own key (Anthropic, OpenAI, DeepSeek, Gemini or OpenRouter) or through any web chat by copy and paste, no key needed: the result is editable shapes. The key goes only to the provider you pick (see [TRUST.md](TRUST.md)).
- Let an AI assistant on your computer (Claude Code, OpenCode, Claude Desktop...) read your drawings and add diagrams, slides and notes: see [mcp/README.md](mcp/README.md).
- Voice and screen sharing while drawing together (up to four people, peer to peer; a TURN relay can be configured for hard networks).
- Presentations: each frame (key F) is a slide. The side panel's presentation tab lists them with thumbnails; present full screen (arrows, space, click or swipe) from any slide, or export them all as a PDF. Each slide takes speaker notes (kept in the frame, so they travel with the drawing), and the slides export to PowerPoint too. A phone becomes the remote: scan a code from the Presentation tab to move the slides and read your notes (sealed end to end, no account needed on the phone).
- Shared folders: GitHub accounts are invited by a link valid seven days, each member keeps a copy in their own repository, and removing a member changes the folder's key.
- Draw together live: named cursors, selections, follow mode. Guests join by link with no account, to edit or (with a second link) only to look, enforced by signatures; changes are end-to-end encrypted and saved by whoever started the session.
- The home screen fits phones and tablets: folders as chips (a sub-folder names its parent), two drawings a row, "New" within thumb reach.

Not yet tried with two real GitHub accounts, nor on a real phone or tablet: see [TRUST.md](TRUST.md).

Planned, and specified before being built: Google Drive storage, voice and screen sharing, presentations with PDF export, and AI with your own key. See [docs/00-product.md](docs/00-product.md) and [docs/07-roadmap.md](docs/07-roadmap.md).

### Two limits of live drawing, and why

- **Leaving the drawing ends your session; the next one has a new link.** Reusing a room could merge what was drawn in it into another drawing and overwrite your work.
- **A live link stays valid for 24 hours and cannot be revoked.** The relay stores nothing and knows no accounts, so it keeps no list to revoke from. Send the link only to people you trust. Whoever still has it can enter the room, but once you have left, nothing drawn there reaches your drawing.

## Your account and your drawings

Skizz is a GitHub App. At the first sign-in you install it on your account: on all repositories (Skizz creates `skizz-drawings` itself) or on a private one you choose, which may be empty. Skizz never picks a public, archived or read-only repository by itself unless it bears one of its own names. Signing in uses a session cookie set by our server; drawings go straight from your browser to GitHub. So that you can work offline, this browser also keeps copies of your drawings. **Sign out** ends the session and erases those copies. Read the known limits in [docs/05-threats.md](docs/05-threats.md) before using a shared computer. Sharing goes through our server, which stores only what your browser encrypted; it sees ids, sizes, times, comment policies, and the GitHub login of members and signed-in commenters. It also counts visits anonymously, which you can turn off (see [TRUST.md](TRUST.md)).

## Getting your drawings back without the app

```sh
git clone https://github.com/<your-account>/skizz-drawings
```

Each drawing is a plain `.excalidraw` JSON file, which any Excalidraw editor opens. Older versions are in `git log`.

## How it works

```
browser ── index.html + ES modules (no build) ──► esm.sh (editor + React, pinned versions)
   │
   ├─ sign-in: GitHub App popup ──► Cloudflare Pages Function (session and repository setup)
   ├─ home: listing (git tree) + dates (GraphQL) + previews (blobs read by sha)
   ├─ editor: autosave ──► one queue ──► GitHub contents API (write only if the sha still matches)
   ├─ move / delete ──► one atomic commit on the listed base (rejected if the branch moved)
   └─ sharing: sealed in the browser (AES-GCM) ──► Pages Functions + D1 (ciphertext only)
```

| Path | Role |
|---|---|
| [index.html](index.html) | page structure and Content-Security-Policy |
| [src/main.js](src/main.js) | composition root: builds the adapters and wires the layers ([docs/06-architecture.md](docs/06-architecture.md)) |
| [src/domain/](src/domain) | pure rules (paths, listing, search, dates, errors) |
| [src/app/](src/app) | save queue and autosave, drawings and folders, navigation, sign-in, sharing, comments, shared folders |
| [src/ports/](src/ports) | what the app needs from storage, session, clock and editor |
| [src/adapters/](src/adapters) | GitHub (API, storage, session), our server's client, encryption, the embedded editor, preview cache |
| [src/ui/](src/ui), [src/styles/](src/styles) | screens, translations and styles |
| [functions/](functions) | the Cloudflare Pages Functions: GitHub sign-in and repository setup, encrypted spaces on D1 |
| [docs/](docs) | product, decisions, requirements, data safety, assumptions, threats, architecture, roadmap, end-to-end checklist |

## Development

No build step and no runtime dependency: plain HTML and JavaScript modules. Sign-in needs the Pages Function, so a plain local server shows the sign-in screen only; `tests/browser/` runs the screens on fake data (`demo.html` is where the pictures above are taken).

```sh
python3 -m http.server 8137   # then open http://127.0.0.1:8137
node scripts/dev.mjs           # the app with the real space functions on a local SQLite
npm install && npm test        # node --test, with fast-check for property tests (dev only)
npm run tools && npm run model  # TLA+ model of the save protocol (downloads TLC once; needs Java 11+)
npm run stamp                  # after changing src/: versions each module and stylesheet address in index.html (checked by npm test)
```

Before each merge, the scenario in [docs/e2e-checklist.md](docs/e2e-checklist.md) is replayed in a real browser.

## License

MIT, see [LICENSE](LICENSE).
