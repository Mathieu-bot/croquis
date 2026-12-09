# Croquis — architecture and code rules

Today the app is three files: `app.js` holds the screens, the navigation and the save queue together; `github.js` is the GitHub client; `lib.js` holds the pure rules. That was fine to get going, but the save protocol (the part that must never lose data) is mixed with DOM code, so it cannot be tested without a browser. Pull request B moves the code into the layers below **without changing behavior**.

## Layers

```
src/
  domain/     pure rules: no I/O, no DOM, no time unless passed in
  app/        use cases: decide what happens, talk to ports, never to the DOM or fetch
  ports/      contracts (JSDoc typedefs) the app needs from the outside world
  adapters/   implementations of the ports: GitHub, IndexedDB, the editor component, the preview renderer
  ui/         DOM: views, dialog, menus, i18n; calls use cases, renders their state
  main.js     composition root: builds adapters, injects them into use cases, starts the UI
index.html    stays at the root (GitHub Pages serves it); loads src/main.js as an ES module
```

**Dependency rule.** An import may only point inward:

| Layer | May import |
|---|---|
| `domain` | nothing |
| `app` | `domain`, `ports` |
| `adapters` | `domain`, `ports` |
| `ui` | `domain`, `app`, `ports` |
| `main.js` | everything |

`tests/static/dependencies.test.js` parses every `import` and fails on a forbidden direction. The rule is enforced by a test, not by goodwill.

## Where today's code goes

| Today | Planned | Notes |
|---|---|---|
| `lib.js` path helpers, `validName`, `conflictPath`, `movePaths` | `src/domain/paths.js` | |
| `listDrawings`, `listFolders`, `folderColor` | `src/domain/listing.js` | |
| `matchesSearch` | `src/domain/search.js` | |
| `relativeTime`, `groupByRecency` | `src/domain/time.js` | `now` is always a parameter |
| `exclusive`, `saveNow`, `saveConflictCopy`, `keepForRetry`, `onChange` fingerprint, autosave timer | `src/app/sync-engine.js` | an object with explicit state, created with a repository, a clock and an editor bridge |
| `createDrawing`, `createFolder`, `moveItem`, `deleteItem`, `fetchListing` | `src/app/workspace.js` | |
| `followHash`, `mountDrawing`, `unmountDrawing` | `src/app/navigation.js` | decides the view; the UI renders it |
| `github.js` | `src/adapters/github-repository.js` | implements `Repository` |
| `renderThumbnail`, `fillThumbnail`, the observer | `src/adapters/thumbnail-renderer.js` + `src/ui/home.js` | |
| editor mount, `serializeAsJSON`, `loadFromBlob` | `src/adapters/editor-bridge.js` | implements `EditorBridge` |
| the rest of `app.js` (home, island, dialog, menus, login) | `src/ui/*.js` | |
| `lib.test.js` | `tests/domain/*.test.js` | |

## Ports (contracts)

```js
/** @typedef {{ path: string, type: "blob" | "tree", sha: string }} Entry */
/** @typedef {{ commit: string, tree: string }} Base */

/** Repository — the drawings repository.
 * listEntries(): Promise<{ entries: Entry[], base: Base, truncated: boolean }>
 * readBlob(sha): Promise<string>
 * writeFile(path, text, sha | undefined, message): Promise<string>   — resolves the new blob sha
 *     rejects ConflictError when sha is not the current blob (A-GH-1)
 * commitChanges(changes: {path, sha | null}[], message, base): Promise<void>
 *     one commit on `base`; rejects ConflictError if the branch moved (A-GH-2)
 * lastModified(paths): Promise<Map<string, Date>>
 * history(path), readAt(path, commit)  — added in F
 * Errors: AuthError (token refused), ConflictError, NetworkError, HttpError{status}
 */

/** DraftStore — added in H. put(path, scene, baseSha), get(path), remove(path), list() */
/** Clock — now(), setTimeout, clearTimeout (fake in tests) */
/** EditorBridge — mount(scene, theme, onChange), unmount(), serialize(), sceneVersion() */
```

The property tests use `tests/fakes/fake-repository.js`, an in-memory implementation that enforces A-GH-1 and A-GH-2 and can be told to fail, conflict or expire the token at a chosen call.

## Code rules (checked at every review)

Each review answers six questions, for our code and for generated code alike:

1. **Naming**: is every name understandable without reading its body?
2. **Functions**: does each function do one thing, at one level of abstraction?
3. **Side effects**: does each function's name announce everything it changes? If not, rename it, or make the effect explicit in a one-line comment at the definition.
4. **Immutability**: can a value change where nobody expects it? Shared state lives in one owner (the sync engine or a use case) and is replaced rather than edited in place, except for the open-drawing record, which only the sync engine mutates.
5. **Errors**: can an error go unnoticed, or be badly described? Every caught error is shown to the user in plain words, rethrown, or logged with the reason it is safe to ignore, in that order of preference.
6. **Duplication**: is one business rule written in two places? Each rule has one home in `domain/`, with its test.

Other rules:
- No build step and no runtime dependency. Development dependencies (property-testing library, model checker) never ship.
- User text goes through `textContent` and `t()` (F12). Never `innerHTML` with data.
- A shortcut with a known limit says so in a comment: `shortcut: <limit>, <when to upgrade>`.
