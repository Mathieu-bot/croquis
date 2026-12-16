# What to read to judge how far Skizz can be trusted

The principle: **a human checks the choices and the formulas; tools check that the code follows them.** There is no need to read all the code. Read in this order. About an hour in total, 30 minutes for the ★ path.

1. ★ [docs/00-product.md](docs/00-product.md): what Skizz is, and what it is not.
2. ★ [docs/01-decisions.md](docs/01-decisions.md): every judgment call with its alternatives, and the open questions. Challenge these first: a well-checked wrong decision is still wrong.
3. [docs/02-requirements.md](docs/02-requirements.md): each journey's acceptance criteria and how it is checked.
4. ★ [docs/03-data-safety.md](docs/03-data-safety.md): the formulas for never losing or exposing a drawing. For each one, ask whether its translation really says what it says.
5. [docs/04-assumptions.md](docs/04-assumptions.md): what GitHub, Drive, Cloudflare and the browser must do. The fragile ones are marked *(assumed)* or *(recheck)*.
6. ★ [docs/05-threats.md](docs/05-threats.md): who could attack, and the known limits, said plainly.
7. [docs/06-architecture.md](docs/06-architecture.md) and [docs/e2e-checklist.md](docs/e2e-checklist.md): where each rule lives, and the scenario replayed before each merge.

## Anonymous statistics
The creator of Skizz sees how many people come, from where and on what, never who they are.
- **Counted, as separate daily totals:** visits, first visits of a browser, country, internet operator, phone, tablet or computer, language, signed in or guest, installed app, time on screen, and which features are used (opening, sharing, commenting, restoring…).
- **Never kept:** IP address, user agent, name, login, drawing, file name.
- **Accounts** are counted through a keyed hash of the account number, different for each day and each month. The "since the beginning" count uses one stable hash per account: a pseudonym, which only the key's holder could test against an account number.
- **Turn it off:** Do Not Track and Global Privacy Control are obeyed: nothing is sent or kept. The report of a visit leaves 15 seconds after it opens.
- **Page views are also counted by Cloudflare Web Analytics**, with no cookie and no identifier, from a script loaded only when your browser does not ask not to be tracked (the same Do Not Track and Global Privacy Control rule). Cloudflare is where Skizz is hosted.
- Past a daily budget nothing more is written. The figures stay in the Cloudflare account and are not published.

## Account session

Signing in with GitHub sets one session cookie, `__Host-skizz_session`, used only to keep you signed in to Skizz. It is not used for the statistics above and is removed when you sign out. Cloudflare Web Analytics remains cookieless.

## AI assistants on your computer (optional MCP server)
The `mcp/` folder holds a small program you can run yourself so that an assistant such as Claude Code can read and add to your drawings. It uses a GitHub token that you create, limited to your drawings repository, and keep in your assistant's own configuration. It sends that token only to GitHub, never to Skizz's server, and each change it makes is a commit you can see and undo in the history.

## Voice and screen sharing
A call inside a live room goes directly between the browsers (WebRTC, encrypted between them). The relay only carries sealed setup messages and never hears or sees the call. Because it is direct, the people in a call can see each other's network address; join only with people you would give the link to. The microphone and the screen picker are your browser's own prompts, and nothing is recorded.

## Your own AI key
The AI assistant draws a diagram, creates slides from a topic or summarises the open drawing. It works two ways. With **a web chat** nothing is sent by Skizz at all: it gives you a request to copy into ChatGPT, Claude, Gemini or any chat, and reads the answer you paste back. With **your own key** it uses a key you paste, from Anthropic, OpenAI, DeepSeek, Google Gemini or OpenRouter. The key goes from your browser straight to the provider you picked, in a request header, and to nobody else: the page's security policy lists these five hosts and no other AI host, so the browser would refuse anything else. It is never sent to our server, never written into a drawing or a link, never put in this browser's storage, and stays in memory until you close the page, sign out or press "Forget the key". What you type goes to that provider, under its own terms, with the texts of the drawing when the assistant reads it: those you selected, or all of them with no selection, their number shown before you send. Images are not sent. With the check turned on (by default), the same goes a second time with the first answer.

## Private notes
Comments on your own drawing, without a link, go to a space of ours that only your account can open. The text is sealed with a key that stays in your repository; the server sees an account name, how many notes, their sizes and times.

## Live drawing
Changes, pointers and names pass through a relay of ours (`live/`) as messages it cannot read: the key stays in the link. It sees who connects from which address, when, and message sizes, and stores nothing. Anyone holding the link can join and draw for 24 hours; only the session's starter saves, and stopping the session takes the others out of it. Tried on `skizz.pages.dev` on 2026-12-11 between two tabs of one computer: both-way drawing, cursors, follow, stop, and the save of the guest's change. Not yet tried: two devices, a phone, images, a lost network.

## Current results

| Check | Result |
|---|---|
| Tests (`npm test`) | examples, property tests of the pure rules, of the save engine (F1–F3) and of moves and deletes (F4) on an in-memory fake storage, the storage contract against the fake and the GitHub adapter's requests, drafts and their recovery (F5), history, deletion and restore, the synced library, offline storage (D15), the sign-in and navigation flows, the session, repository lookup; the space routes on a SQLite stand-in for D1 (rights, quotas, rate limit, comment deletion); share links, comment threads, shared folders with key changes; a server that hides, flags or replays documents; live rooms (relay rules, passes, sessions converging through them with the real encryption, reconnection); the comments panel, slides, the PDF writer and the home screen without a browser |
| Model of the save protocol (`npm run model`) | F1–F3 hold, also when the tab closes and is reopened (F5); each of the 4 bug variants is caught |
| Static checks | layer dependency rule, exact and shared esm.sh versions, CSP hosts, no credential in the sources, stamped files up to date, both dictionaries (same keys, all used, no French outside them) |
| End-to-end checklist | M1, on 2026-12-10 on `skizz.pages.dev`: step 1 passed (sign out with an unsaved edit saves it first, or is refused when it cannot save; after an ended session, signing in again keeps the drawing open and saves the edit), simulating the network failure and the ended session in the page; step 11 passed. M0 steps 0, 2–7, 9 and 10 passed the same day, before M1; step 8 not replayed. Not tried: a first sign-in with a new GitHub account, a tablet with a pen. M3 so far (drafts, history, recently deleted, library): checked in the browser on fake data and, for history, read-only on `skizz.pages.dev`; checklist 6, 12 and 19 not yet replayed on a real repository. M4–M5 (share links, comments, shared folders) are live on `skizz.pages.dev`; steps 13–15 not yet replayed with two real GitHub accounts. Step 8 not yet replayed on a real phone or tablet |
| Home memory with 200 drawings (step 20) | JS heap 14 MB used, 33 MB allocated, with all 200 previews drawn (`tests/browser/budget.html`, fake storage). Full page memory in the task manager: to read by hand, budget 150 MB |
| Provider facts | checked in the official docs on 2026-12-09 (marked *verified* in docs/04-assumptions.md) |
| Open questions | O1, O3 and O6 settled; O2 (remaining part), O4, O5 and O7 settled by a prototype before their milestone |

Every "not yet" has its milestone in [docs/07-roadmap.md](docs/07-roadmap.md).
