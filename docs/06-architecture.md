# Skizz — architecture and code rules

Before M0 the save protocol, the part that must never lose data, was mixed with DOM code in one `app.js`, so it could not be tested without a browser. Milestone M0 moved the code into the layers below without changing behavior; the save engine now runs in `node --test` against an in-memory fake storage. Each later milestone adds to them.

## Layers

```
src/
  domain/     pure rules: paths, listing, order, search, slide order, errors the user reads. No I/O, no DOM, time passed in
  app/        use cases: sync engine (queue, autosave, conflicts, drafts), workspace, navigation,
              sharing, shared folders. Talk to ports, never to the DOM or fetch
  ports/      contracts the app needs: Storage, Drafts, Server, Clock, Editor
  adapters/   github-storage, drive-storage, indexeddb-drafts, server-client, crypto, editor, previews
  ui/         views, dialogs, menus, i18n.js and one dictionary per language (locales/); call use cases, render their state
  main.js     composition root: picks the storage adapter after sign-in, wires everything
functions/    Cloudflare Pages Functions: GitHub code exchange; from M4 the encrypted spaces (D1)
index.html    stays at the root; loads src/main.js as an ES module and src/styles/*.css (no build)
```

**Dependency rule.** An import may only point inward:

| Layer | May import |
|---|---|
| `domain` | nothing |
| `app` | `domain`, `ports` |
| `adapters` | `domain`, `ports` |
| `ui` | `domain`, `app`, `ports` |
| `main.js` | everything |
| `functions/` | its own files only; it shares no code with the page except the message formats |

`tests/static/dependencies.test.js` parses every `import` and fails on a forbidden direction.

## Ports

- **Storage:** the contract in [03-data-safety.md](03-data-safety.md). GitHub and Drive implement it; `tests/fakes/fake-storage.js` implements it in memory and can fail, conflict or expire the session at a chosen call.
- **Drafts:** `put`, `get`, `remove`, `list` (IndexedDB).
- **Spaces:** our server's encrypted spaces; sends and receives **ciphertext only** (F6).
- **Rooms:** the live room of a shared drawing; sealed bytes only (`src/ports/room.js`).
- **Cipher:** keys, sealing and opening, wrapping a key for a member.
- **Clock:** `now`, timers (fake in tests).
- **Session:** sign in through GitHub, go on to its install screen, close its window (`src/ports/session.js`).
- **Editor:** mount, unmount, serialize, scene version.

## Code rules (checked at every review)

Each review answers six questions, for our code and for generated code alike:

1. **Naming**: is every name understandable without reading its body?
2. **Functions**: does each function do one thing, at one level of abstraction?
3. **Side effects**: does each function's name announce everything it changes? If not, rename it, or make the effect explicit in a one-line comment at the definition.
4. **Immutability**: can a value change where nobody expects it? Shared state lives in one owner (the sync engine or a use case) and is replaced rather than edited in place, except for the open-drawing record, which only the sync engine mutates.
5. **Errors**: can an error go unnoticed, or be badly described? Every caught error is shown to the user in plain words, rethrown, or logged with the reason it is safe to ignore, in that order of preference.
6. **Duplication**: is one business rule written in two places? Each rule has one home in `domain/`, with its test.

Other rules:
- No build step. At run time, only the editor component and Google's sign-in library are loaded, at pinned versions.
- Pinned versions are exact and are the **latest stable releases**, checked at the start of each milestone, with one exception: the editor is pinned to a `next` build (0.18.0-02fbf77), because its stable release 0.18.1 lacks sticky notes, the minimap, the lasso and the command palette. It moves by hand, after the demo page has been checked. Drawings saved by a newer build may not open as before in an older one. React is at 19.3.1, its latest stable release (the editor supports React 17 to 19). Development tools (property-testing library, model checker) never ship.
- User text goes through `textContent` and `t()` (R13). Never `innerHTML` with data. An error the user reads is a `UserError` carrying a dictionary key, translated when shown.
- A shortcut with a known limit says so in a comment: `shortcut: <limit>, <when to upgrade>`.
