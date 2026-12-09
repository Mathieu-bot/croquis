# Croquis — decisions

Each decision records the question, the options, the choice and its consequences. A decision changes only by editing this file first.

Free-tier figures marked *(recheck)* change over time. They are rechecked against the provider's pricing page right before the milestone that depends on them.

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
- **Consequence:** if our server disappears, every user still has all their own drawings. Shared folders are also mirrored to each member's storage (D11).

## D3 — Server provider: Cloudflare
- **Options:**
  - Supabase: all-in-one, but a free project pauses after about a week without visits;
  - Neon: Postgres only, sleeps after 5 minutes but wakes by itself;
  - Cloudflare: Workers, D1, Durable Objects and R2.
- **Choice: Cloudflare alone.**
  - It never pauses.
  - One provider covers sign-in code exchange, the database (D1), real-time rooms (Durable Objects) and file storage (R2).
  - Free quotas fit a small app *(recheck)*: Workers 100,000 requests/day; D1 5 GB per account and 100,000 rows written/day; Durable Objects 100,000 requests/day; R2 about 10 GB.
- **Plan B:** Neon, if a relational database bigger than D1 is ever needed.
- **Consequence:** our server code is small JavaScript Workers, kept in this repository under `server/`.

## D4 — Two storage providers, chosen at sign-in
- **Choice:** the welcome screen offers **"Continue with Google"** (Drive) and **"Continue with GitHub"** side by side. Both sit behind one storage interface (see [06-architecture.md](06-architecture.md)).

| | Google Drive | GitHub |
|---|---|---|
| Sign-in | one click | one click, plus "install on the drawings repository" the first time |
| Server needed for sign-in | no | yes (code exchange needs a secret) |
| Access granted | only the files Croquis created | only the drawings repository |
| History | Drive revisions: limited (D7) | full git history |
| Conflict detection | to confirm (O2) | exact (compare-and-swap on the file's sha) |
| Moving a folder | one metadata change | one atomic commit |

## D5 — Google sign-in
- **Choice:** Google's browser sign-in library with the `drive.file` permission. Croquis sees only the files it created or the user opened with it.
- **How it works:**
  - no server is needed for Drive access;
  - the server verifies the Google identity only for features that need one (comments by signed-in people, shared folders).
  - Drive access tokens are short-lived and renewed with Google's library.

## D6 — GitHub sign-in: a GitHub App
- **Options:** an OAuth app (one click, but access to **all** the user's repositories), or a GitHub App (access limited to the repositories it is installed on).
- **Choice: GitHub App.**
  - First run: create the private drawings repository, then install the app on it alone. The exact two-step flow is confirmed by a prototype (O1).
  - Our Worker exchanges the sign-in code, because GitHub requires a secret that cannot live in the page.
  - It also refreshes the short-lived user token.
- **Consequence:** the current "paste a token" screen goes away.

## D7 — History depends on the storage provider
- **GitHub:** every save is a commit, so the history is complete and permanent.
- **Drive:** keeps a file's old revisions for a limited time (about 30 days or 100 revisions) unless a revision is marked "keep forever", which is itself capped per file *(recheck)*.
- **Choice:** on Drive, Croquis marks one revision per editing session "keep forever". The history screen says plainly how far back it goes.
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
  - **Can edit**: the link opens a live collaboration room (D12).
- **Revoking a link:** deletes the server copy, so the link stops working.
- **Open:** what an "edit" link does while the owner is offline (O3).

## D10 — Comments
- **Choice:** each share sets its own comment policy: **anyone with the link** (who types a name), or **signed-in people only** (Google or GitHub identity).
  - Comments are pinned to a point on the drawing.
  - They are encrypted like the share (D8).
  - Spam is limited by a per-address rate limit in the Worker.

## D11 — Shared folders
- **Choice:**
  - A shared folder lives **on our server**, encrypted with a folder key that only members hold.
  - Members are invited by a link carrying the key.
  - Each member's app keeps an **automatic copy** in their own storage, so nothing is lost if our server disappears.
  - Removing a member rotates the key for new content.
- **Known limit:** a removed member keeps what they had already copied.
- **Edits:** two members editing the same drawing at the same moment go through a live room (D12). Edits made offline at the same time follow the conflict rule: both versions are kept.

## D12 — Live collaboration, voice and screen sharing
- **Choice:**
  - One Durable Object per room relays the encrypted messages.
  - Voice and screen go **peer to peer** with WebRTC, using the room only to exchange connection details.
  - Strict networks need a relay for the media (TURN). A free TURN service is chosen at that milestone *(recheck)*.
- **Who saves:** only members with access to the drawing's storage save it. A guest's changes reach storage through them.

## D13 — Presentation and PDF
- **Choice:**
  - Frames become slides, in the order of their names when they are numbered, otherwise top to bottom then left to right.
  - A phone can act as a remote by scanning a code.
  - PDF export goes through the browser's print engine, with no added library.
  - PPTX export comes later.

## D14 — AI with the user's own key
- **Choice:**
  - Off by default.
  - The user enters a provider and a key, kept in the browser only.
  - Requests go from the browser to the provider, and only after an explicit action, with only the selection.
  - If a provider forbids direct browser calls, the milestone decides between a pass-through Worker that never stores the key, or dropping that provider (O5).

## D15 — Offline
- **Choice:**
  - The app shell is cached (service worker).
  - Edits made without a network are kept as **local drafts** (IndexedDB) and sent on reconnect, under the same conflict rule as any save.
  - Drafts are the only drawing data ever kept on the device, and only until they are stored.

## D16 — Interface languages
French and English, following the browser, French by default. All strings live in one dictionary per language.

## D17 — How the specification is written
- **Lean:** product journeys with acceptance criteria ([02-requirements.md](02-requirements.md)).
- **Formal** only where a failure costs data ([03-data-safety.md](03-data-safety.md)): logic formulas, a TLA+ model checked by TLC, and property tests on the real code.
- Every requirement is classified with three questions: can it be written without ambiguity? Is it already solved by a proven component? Would a failure cost data or trust?

## Open questions (settled by a small prototype before the milestone that needs them)

| # | Question | Needed by | Why it matters |
|---|---|---|---|
| O1 | Can a GitHub App create the user's repository and then be installed on it alone, in a two-screen flow? Or must the user create it from a template link first? | M1 | sign-in friction for GitHub users |
| O2 | Does the Drive API reject an update when the file changed since we read it (a precondition on revision or ETag)? | M2 | without it, two devices saving at the same moment could overwrite each other on Drive; the fallback (check the revision just before writing) leaves a short race window |
| O3 | An "edit" share link while the owner is offline: (a) refuse to edit, (b) edit the encrypted copy and merge into the owner's storage later, under the conflict rule? | M4 | collaboration without the owner online |
| O4 | Current free quotas of Workers, D1, R2, Durable Objects and a TURN service | M4–M6 | cost must stay zero |
| O5 | Which AI providers accept calls straight from a browser? | M8 | the key must not pass through our server |
| O6 | Move the app from `<account>.github.io` (an origin shared with every other site of the account) to its own origin, for example a free Cloudflare Pages domain? | M1 | other sites on the same origin could read the sign-in tokens ([05-threats.md](05-threats.md)) |
