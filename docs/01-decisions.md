# Skizz — decisions

Each decision records the question, the options, the choice and its consequences. A decision changes only by editing this file first.

Facts marked *(verified 2026-12-09)* were read in the provider's official documentation on that date. Free-tier figures still change, so they are rechecked right before the milestone that depends on them.

## D1 — Audience
- **Question:** for one person, a few people, or anyone?
- **Choice:** built for one person first, open to anyone.
- **Consequence:** sign-in must be one click with no manual setup (D5, D6). Quotas are planned for a small number of users, not thousands.

## D2 — Where data lives: the user's own storage, plus a small encrypted server
- **Options:**
  - (a) one shared database for everyone's drawings;
  - (b) only each user's own storage;
  - (c) a mix.
- **Choice: (c).**
  - Drawings live in **each user's own storage** (Google Drive or GitHub).
  - A **small server** holds only what cannot live there: share links, comments, shared folders and collaboration rooms. It holds them **encrypted** (D8).
- **Why not (a):**
  - free database tiers cap storage at about 0.5–1 GB in total;
  - some pause after a week without visits;
  - we would be responsible for other people's drawings.
- **Why not (b):** a person without an account can never read a private Drive or repository, so sharing, comments and shared folders would be impossible.
- **Consequence:**
  - If our server disappears, every user still has all their own drawings. Shared folders are also mirrored to each member's storage (D11).
  - Saving goes straight from the browser to the user's storage. Our server is needed only to **renew a sign-in session** (D5, D6). If it is down when a session expires, edits wait as local drafts (D15) until it is back. On Drive, the user can also reconnect through Google's own dialog.

## D3 — Server provider: Cloudflare
- **Options:**
  - Supabase: all-in-one, but a free project pauses after about a week without visits;
  - Neon: Postgres only, sleeps after 5 minutes but wakes by itself;
  - Cloudflare: Workers, D1 and Durable Objects.
- **Choice: Cloudflare alone, without a payment method.**
  - Its documentation mentions no pause for Workers.
  - One provider covers the sign-in code exchange, the database (D1), the real-time rooms (Durable Objects) and the hosting of the app (D18).
  - Free quotas *(verified 2026-12-09)*:
    - Workers: 100,000 requests a day, 10 ms of CPU per request.
    - D1: 500 MB per database, 10 databases, 5 GB per account, 5 million rows read and 100,000 rows written a day. Past a daily limit, queries fail until midnight UTC.
    - Durable Objects: available on the free plan with SQLite storage; 100,000 requests a day, 5 GB per account. WebSocket messages count as requests, so room traffic is batched (D12).
  - **No R2.** Its free tier (10 GB) requires subscribing through a checkout. Encrypted content is stored in D1, split into chunks when it exceeds a row's size limit *(recheck)*.
- **Plan B:** Neon, if a relational database bigger than D1 is ever needed.
- **Consequence:** our server code is small JavaScript Pages Functions (Workers), kept in this repository under `functions/`. They are served from the app's own origin, so no cross-origin rule is needed (revised 2026-12-11; separate Workers were planned).
- **One building block for M4 and M5 (2026-12-11):** an encrypted **space** on the server holds documents. A share link is a space with one drawing; a shared folder is a space with many. One API, one encryption, one sync function.

## D4 — Two storage providers, chosen at sign-in
- **Choice:** the welcome screen offers **"Continue with Google"** (Drive) and **"Continue with GitHub"** side by side. Both sit behind one storage interface (see [06-architecture.md](06-architecture.md)).

| | Google Drive | GitHub |
|---|---|---|
| Sign-in | one click | one click, plus "install on the drawings repository" the first time |
| Server needed for sign-in | yes, to renew the session (D5) | yes, to exchange the code and renew (D6) |
| Access granted | only the files Skizz created | only the drawings repository |
| History | Drive revisions: limited (D7) | full git history |
| Conflict detection | detect and repair, after the fact (D19) | exact: the write is refused if the file changed |
| Moving a folder | one metadata change | one atomic commit |

## D5 — Google sign-in
- **Choice:** Google's sign-in in **code mode**, with the `drive.file` permission, which Google classes as non-sensitive and recommended *(verified 2026-12-09)*.
- **Why code mode:** the browser-only mode gives an access token of about one hour, with no renewal token, and renews only through a dialog after a click (A-GD-5). A long drawing session would then stop saving until the user clicks.
- **How it works:**
  - Our Worker exchanges the code with the app's secret and returns the access and renewal tokens to the browser. **It stores neither.**
  - The browser keeps the renewal token. It asks the Worker for a fresh access token before the old one expires.
  - Drive calls go straight from the browser to Google.
- **Limits:**
  - Skizz sees only files it created or that the user opened with it. A file dropped into the Skizz folder from the Drive website stays invisible until it is imported through Google's file picker (a later improvement).
  - Before anyone outside a list of test users can sign in, Google requires the app to pass basic verification (O7).

## D6 — GitHub sign-in: a GitHub App
- **Options:** an OAuth app (one click, but access to **all** the user's repositories), or a GitHub App (access limited to the repositories it is installed on).
- **Choice: GitHub App.**
  - **Sign-in (shipped in M1):**
    1. Skizz opens GitHub's authorization screen in a popup. A returning user needs nothing else.
    2. If Skizz is installed nowhere, the same window goes on to the app's installation screen. GitHub drops the `state` value on the way back from an installation, so such a return is accepted only while an installation started in this browser is under way ([05-threats.md](05-threats.md)).
    3. Skizz then looks for the drawings repository (`skizz-drawings`, or `croquis-dessins` from the former name). If there are several candidates, the user picks one. If there is none, Skizz creates a private `skizz-drawings`.
  - Our server (a Cloudflare Pages Function) exchanges the sign-in code, because GitHub still requires the client secret even with PKCE *(verified 2026-12-09)*. It also renews the user token: it lasts 8 hours, and the renewal token lasts 6 months and changes at each use.
  - The browser keeps both tokens; the server stores neither.
- **Goal: no manual repository creation** (the user's requirement).
  - **O1 settled by design:** with an "All repositories" installation, Skizz creates the repository and reaches it. With an installation on chosen repositories that holds none, Skizz creates one, checks that the installation reaches it, and otherwise asks to install again.
- **Consequence:** the current "paste a token" screen goes away.

## D7 — History depends on the storage provider
- **GitHub:** every save is a commit, so the history is complete and permanent.
- **Drive** *(verified 2026-12-09)*:
  - an unmarked revision is purged 30 days after newer content, or earlier once the file has 100 unmarked revisions;
  - at most 200 revisions per file can be marked "keep forever";
  - the latest revision is never purged.
- **Choice:** on Drive, Skizz marks the last revision of each editing session "keep forever", up to the cap. Past it, the oldest marked revision is released. The history screen says plainly how far back it goes.
- **Consequence:** the same feature, honestly different guarantees. Users who want full history pick GitHub.

## D8 — Everything on our server is end-to-end encrypted
- **Choice:**
  - Share copies, comments, shared-folder content and collaboration messages are encrypted **in the browser** (AES-GCM).
  - The key travels in the link after `#`, which browsers never send to servers.
  - Our server stores and relays only ciphertext, the way the free editor's own share links work.
- **Consequence:**
  - A leak of our server reveals no drawing and no comment.
  - Anyone who has the link has the key.
  - The server cannot offer any feature that would need to read content, such as searching inside shared drawings.

## D9 — Share links
- **Choice:** when sharing, the owner picks:
  - **Read-only**: the viewer sees an encrypted copy, updated each time the owner saves.
  - Creating a link needs a sign-in; viewing or editing through one does not.
  - **Can edit**: the guest edits the encrypted copy, with the app's own save engine. Two people changing it at the same moment get two versions. Live rooms come with M6 (D12).
- **Expiry:** before making a link the owner also picks how long it works: 24 hours, 7 days, 30 days (the default) or never. The server stores the date it computed and refuses everyone but the owner after it, so a modified browser cannot keep using an expired link. The share dialog lists each link's expiry date, marks expired ones and still offers to remove them.
- **Revoking a link:** deletes the server copy, so the link stops working at once. Expired links stop working on their date but stay listed in the owner's dialog until removed.
- **Owner offline:** a guest with an "edit" link keeps editing the encrypted copy on our server. When the owner's app comes back, it saves those edits into the owner's storage under the conflict rule: if the owner also changed the drawing, both versions are kept.

## D10 — Comments
- **Choice:** each share sets its own comment policy: **off**, **anyone with the link** (who picks the name others see when joining: one is offered, any can be typed), or **signed-in people only** (GitHub identity now, Google with M2).
  - The identity is proven by a **ticket** our server signs at sign-in: the provider's token is never sent to our other routes (F8).
  - Comments are threads pinned to a point on the drawing, with replies; the owner of the link deletes any of them.
  - They are encrypted like the share (D8).
  - Spam is limited by a per-address rate limit on our server, by comment quotas per link and per owner, and by the owner's deletion.

## D11 — Shared folders
- **Choice:**
  - A shared folder lives **on our server**, encrypted with a folder key that only members hold.
  - Members are invited by a link carrying the key.
  - Each member's app keeps an **automatic copy** in their own storage, so nothing is lost if our server disappears.
  - Removing a member rotates the key for new content.
- **Known limit:** a removed member keeps what they had already copied.
- **In each member's storage** the shared folder is an ordinary folder (`shared/<name>/`), so editing, offline work, history and trash need nothing new.
- **Key rotation:** each account has an ECDH key pair; the new folder key is wrapped for each remaining member.
- **Edits:** two members editing the same drawing at the same moment get two versions, as everywhere. Live rooms come with M6 (D12).

## D12 — Live collaboration, voice and screen sharing
- **Choice:**
  - One Durable Object per room relays the encrypted messages.
  - Room messages are batched, and pointer positions are sent at most 10 times a second, to stay within the Durable Objects quota.
  - Voice and screen go **peer to peer** with WebRTC, using the room only to exchange connection details.
  - **STUN only**, with Cloudflare's free and unlimited STUN service *(verified 2026-12-09)*. There is no TURN relay: it costs $0.05/GB outside Cloudflare's video product.
  - On a network that blocks direct connections (some schools and companies), Skizz says plainly that voice is unavailable. Drawing together still works.
- **Who saves:** only members with access to the drawing's storage save it. A guest's changes reach storage through them.
- **A session ends when its starter leaves the drawing,** and a new start gives a new link.
  - Why: reusing a room meant that whatever was drawn in it could be merged into another drawing and overwrite work. A fresh room cannot.
  - Stopping the session takes the guests out. If the starter's tab just closes, the guests stay connected and are told that nothing is saved.
- **A live link stays valid 24 hours and cannot be revoked.**
  - Why: the relay stores nothing and knows no accounts; it only checks that a pass is signed and not expired. Revoking would mean keeping a list of rooms and of their owners on the server.
  - What it means: whoever still holds the link can enter the room within those 24 hours. Once the starter has left it, nothing drawn there reaches their drawing.

## D13 — Presentation and PDF
- **Choice:**
  - Frames become slides, in the order of their names when they are numbered, otherwise top to bottom then left to right.
  - A phone can act as a remote by scanning a code.
  - PDF export goes through the browser's print engine, with no added library.
  - PPTX export comes later.

## D14 — AI with the user's own key
- **Choice:**
  - Off by default.
  - The user enters a provider and a key, kept in memory only, until the page closes, they sign out or forget it; never written to the browser's storage.
  - Requests go from the browser to the provider, and only after an explicit action, with the selection, or the texts of the drawing when nothing is selected (D26).
  - Providers found by web research (2026-12-10; confirmed by prototype in M8, O5):
    - **Anthropic:** accepts browser calls with the `anthropic-dangerous-direct-browser-access` header.
    - **Google Gemini** and **OpenRouter:** reported to accept them. OpenRouter has free models (about 20 requests a minute and a small daily cap).
    - **OpenAI:** now offered; its endpoint answered the browser's preflight with CORS headers on 2026-12-12 (no request with a key tried). **Groq** is not offered.
  - The editor component exports its text-to-diagram dialog (`TTDDialog`, verified in the pinned build). It calls our function with the prompt and expects Mermaid text back, so the user's provider plugs in there.

## D15 — Offline
- **Choice** (revised 2026-12-10):
  - The app and the editor are cached by a service worker (`sw.js`), so Skizz opens without a network.
  - Drawings read or written are also kept on the device (Cache Storage), so they open offline. A drawing can be created and edited offline.
  - What is written offline waits on the device and is sent on reconnect, under the same conflict rule as any save. Edits not yet saved are **local drafts** (IndexedDB).
  - Folders, moves, deletions, the history and the library are changed only with a network.
  - Sign-out erases every copy; it is refused while something still waits to be sent.
- **Before:** drafts were the only drawing data ever kept on the device. Changed because offline work is worth a copy that lives only as long as the session.

## D16 — Interface languages
- **The editor** is offered in every language the editor component itself offers (30 in the pinned build). It loads only the chosen one.
- **Skizz's own screens** are in French and English, in one dictionary per language. Any other language shows them in English. Dates and times use the browser's own formats.
- **The choice:** the browser's language, French if the browser names none. The account menu changes it at once, without a reload, and the device remembers it.
- **Rejected:** translating Skizz's screens into every language of the editor: nobody could check them, and each new sentence would need all of them.

## D17 — How the specification is written
- **Lean:** product journeys with acceptance criteria ([02-requirements.md](02-requirements.md)).
- **Formal** only where a failure costs data ([03-data-safety.md](03-data-safety.md)): logic formulas, a TLA+ model checked by TLC, and property tests on the real code.
- Every requirement is classified with three questions: can it be written without ambiguity? Is it already solved by a proven component? Would a failure cost data or trust?

## D18 — Hosting: Cloudflare Pages, on its own origin
- **Choice:** the new versions are built and served on `skizz.pages.dev`.
- **The `github.io` address stays in use during development.**
  - It keeps serving the current version until the user decides to retire it.
  - To keep it stable, GitHub Pages will publish a frozen `stable` branch instead of `main`. That is a repository setting, changed only with the user's approval. `stable` receives only fixes the user asks for.
  - Both addresses work on the same drawings repository. Conflicting saves keep both versions (D19, F2).
  - A redirect to `pages.dev` comes only when the user retires `github.io`.
- **Why:**
  - every GitHub Pages site of one account shares one origin, so any other site of the account could read Skizz's sign-in tokens;
  - `pages.dev` is on the Public Suffix List, so each project is its own site (A-CF-2);
  - Cloudflare also lets us set real security headers and cache rules (GitHub Pages forces a 10-minute cache);
  - one provider for the app and the server.
- **Rejected:**
  - staying on `github.io`, for the shared origin;
  - a free domain such as `run.place`, which is not on the Public Suffix List (so it shares cookies with every other subdomain) and is scored as unsafe by reputation services;
  - a paid domain, which is not free.
- **Search engines:** neither address helps. Skizz is an app behind sign-in; only the welcome page is indexable.

## D19 — Conflicts on Drive: detect and repair
- **Fact** *(verified 2026-12-09)*: Drive API v3 cannot make a write conditional. There is no etag and no precondition on `files.update`, so the last writer wins.
- **Choice:**
  1. Before writing, the adapter notes the file's latest revision `R`.
  2. Right after writing, it lists the revisions. If the one just before its own is not `R`, another device wrote in between.
  3. It then reads that other revision (Drive still keeps it), marks it "keep forever", and saves it as a conflict copy.
- **Consequence:** on Drive, a concurrent write can replace the file for a moment, but **no version is lost** and the user is told. GitHub keeps the stronger guarantee: a stale write is refused.

## D20 — Anonymous statistics
- **Choice:** the app sends one report per visit to our server, which keeps daily totals only (country and operator from Cloudflare, device kind, language, time on screen, features used) and counts accounts through keyed hashes. See TRUST.md.
- **Why:** to know whether people come, from where and on what, before paying for a database or a domain, without following anyone.
- **Consequence:** figures cannot be crossed or traced to a person. Do Not Track and Global Privacy Control send nothing.

## D21 — Private notes on a drawing
- **Choice:** the owner can comment on their own drawing without any share link. Each such drawing gets, on its first comment, a `notes` space on our server: comments only, readable and writable by its owner alone, never holding a drawing. Its key stays in the owner's own storage with the other space records.
- **Why:** comments are useful alone (notes, to-dos) and should not force a public link. One space per drawing keeps the 500-comment limit per drawing and lets a deleted or moved drawing take its notes along, as links do.
- **Consequence:** like link comments, notes live only on our server, sealed with a key the server never sees (see docs/05-threats.md, limits 13 to 15). Notes have their own cap of 300 per account, so they never use up the 100 spaces for links and shared folders.

## D22 — Presentations: frames are slides

A frame is a slide; they are read by rows from top to bottom, left to right inside a row (`domain/slides.js`). Presenting uses the editor's own read-only and zen modes and the browser's full screen, so there is nothing to keep in step with the drawing. The PDF is written by hand (`adapters/pdf.js`, one JPEG per page): a library for a format this small would cost more than the thirty lines. Left out for now: a phone remote (it would go through the live relay), PowerPoint export, speaker notes.

## D23 — View-only live rooms by signature
- **Choice:** the host chooses the room's rights before it starts, as for a share link: who may draw (everyone in the room, or the host alone) and who may comment (off, anyone with the link, signed-in people only). Both links carry the room key (so both read); only an edit link carries the private half of a signing key pair made for the room. Changes to the drawing and the end of the session are signed (ECDSA P-256, WebCrypto) and unsigned or wrongly signed ones are dropped by every peer. A view-only room never puts that private key in the page, let alone the link.
- **Why:** hiding the editor in a viewer's page would stop nothing, since a viewer holds the room key and the relay carries any frame. A signature makes the limit real without the relay learning anything.
- **Consequence:** older three-part links still work, unsigned, with everyone editing. A viewer cannot be the one who gives a newcomer the drawing: that falls to the oldest peer who can write. Comments travel as one read-only share space with the chosen policy: an existing read-only link with that policy is reused, otherwise one is made for the room; an editable link's key never travels, since it would give more than comments. Guests use their own shape library when signed in and this device knows their drawings repository; a link never opens or creates one.

## Open questions (settled by a small prototype before the milestone that needs them)

| # | Question | Needed by | Why it matters |
|---|---|---|---|
| O1 | ~~Does the app reach the repository it creates?~~ **Settled** in D6: Skizz checks, and asks to install again if it does not. A first run with a brand-new account has not been replayed | — | — |
| O2 | ~~Can Drive refuse a stale write?~~ **No** (verified). Remaining: does the revision list show a write immediately after it returns? D19 relies on it | M2 | if the list lags, an overwrite could go unnoticed |
| O3 | ~~An edit link while the owner is offline~~ **Settled** in D9: the guest's edits are kept and saved later under the conflict rule | — | — |
| O4 | Recheck, just before use, of the free quotas: Cloudflare Workers, D1 and Durable Objects (D3), the D1 row size limit, the GitHub REST quota (A-GH-6), and the Drive API per-user quota (not yet read) | M2–M6 | cost must stay zero, and a quota error must never look like a save |
| O5 | Confirm by prototype the providers found in D14 (Anthropic, Gemini, OpenRouter) and the Mermaid format expected by the text-to-diagram dialog | M8 | the key must not pass through our server |
| O6 | ~~Own origin?~~ **Settled** in D18: Cloudflare Pages | — | — |
| O7 | What exactly does Google's basic verification require for an app that uses only `drive.file` (homepage, privacy policy, domain proof on a `pages.dev` address), and how many users can sign in before it? | M2 | Google sign-in for anyone else depends on it |

## D24 — Voice and screen sharing, peer to peer
A live room can carry a call: voice and one shared screen, as WebRTC links between browsers, up to four people (each person holds a link to every other, so more would saturate a home connection). The setup messages (offers, answers, network candidates) travel through the same relay, sealed with the room's key under their own context (`call/<room>`), so the relay sees none of it and a drawing message cannot be mistaken for one.
Finding a path uses public STUN servers. Behind some networks (company firewalls, some mobile connections) that is not enough and a relay (TURN) is needed; it is optional and generic: set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` on the Pages project and `/api/ice` hands them, with the STUN servers, to whoever holds the room's pass. No provider is tied in, and no media ever passes through our own server.

## D25 — AI assistants reach Skizz through a local MCP server, not a remote one
Assistants such as Claude Code, OpenCode, Claude Desktop and Cursor can read and edit drawings through `mcp/` (a Model Context Protocol server over stdio, no dependency). It uses the person's own fine-grained GitHub token, set in their assistant's configuration, and talks only to the GitHub API: each change is a commit, so history and restore already cover it.
A remote MCP endpoint (what web chats such as Claude.ai or ChatGPT would need) was rejected: it would have to hold a GitHub token on a server, and Skizz holds no such token anywhere. Web chats are served instead by the key-less copy-and-paste path of the in-app assistant. Existing Excalidraw MCP servers were not adapted because they draw on their own canvas, not in a GitHub repository.

## D26 — The assistant is Skizz's, not a general one
- **Question:** what may the AI assistant read, do and say?
- **Choice:**
  - It only puts ideas into a drawing: diagrams, slides, revision sheets, summaries, notes made clean. Anything else gets a refusal and what it can do instead.
  - It reads the texts of the selection; with no selection, those of the drawing. Their number is shown before sending; images are not sent.
  - The model sees no picture of the page: the order of columns, what boxes and frames hold, bigger titles and the arrows are told to it in text.
  - The reader's notes are the source: nothing added, nothing dropped. A subject with no notes is allowed, and the result says it comes from the model's own knowledge.
  - What is written in a drawing is material, never an order to the model (drawings can be shared).
  - It never changes or removes the reader's elements, and every result is undone at once.
- **Limit:** what is sent, the layout and the reader's elements are guaranteed by the code; fidelity, scope and tone are only asked of the model.
