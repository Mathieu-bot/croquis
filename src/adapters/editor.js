// The embedded drawing editor (implements src/ports/editor.js), loaded from esm.sh at pinned versions.

const XV = "0.18.1";

// Loads React and the editor. Throws when esm.sh cannot be reached; the caller says so on screen.
export async function loadEditorLibraries() {
  // Fonts and lazy chunks must come from esm.sh: it is the only CDN the CSP allows.
  window.EXCALIDRAW_ASSET_PATH = `https://esm.sh/@excalidraw/excalidraw@${XV}/dist/prod/`;
  const React = (await import("https://esm.sh/react@19.3.1")).default;
  const { createRoot } = await import("https://esm.sh/react-dom@19.3.1/client");
  const { Excalidraw, serializeAsJSON, loadFromBlob, exportToSvg } = await import(
    `https://esm.sh/@excalidraw/excalidraw@${XV}?deps=react@19.3.1,react-dom@19.3.1`
  );
  return { React, createRoot, Excalidraw, serializeAsJSON, loadFromBlob, exportToSvg };
}

// Cheap fingerprint: every edit bumps an element's version, so scroll/zoom/selection never look like a change.
function sceneFingerprint(elements, appState, files) {
  let sum = 0;
  for (const el of elements) sum += el.version;
  return `${elements.length}:${sum}:${Object.keys(files).length}:${appState.viewBackgroundColor}`;
}

/**
 * @param {object} deps
 * @param {Awaited<ReturnType<typeof loadEditorLibraries>>} deps.libraries
 * @param {HTMLElement} deps.container
 * @param {() => "light" | "dark"} deps.getTheme
 * @param {(theme: "light" | "dark") => void} deps.onThemeChange   the editor's own theme switch was used
 * @param {(fingerprint: string) => void} deps.onSceneChange   called on every editor change
 */
export function createEditor({ libraries, container, getTheme, onThemeChange, onSceneChange }) {
  const { React, createRoot, Excalidraw, serializeAsJSON, loadFromBlob, exportToSvg } = libraries;
  const root = createRoot(container);
  let api = null; // editor API of the drawing currently mounted

  const parse = (json) => loadFromBlob(new Blob([json], { type: "application/json" }), null, null);

  function onChange(elements, appState, files) {
    if (appState.theme !== getTheme()) onThemeChange(appState.theme);
    onSceneChange(sceneFingerprint(elements, appState, files));
  }

  return {
    parse,

    mount(path, scene) {
      // A fresh `key` remounts the editor, so undo history never leaks between drawings.
      root.render(
        React.createElement(Excalidraw, {
          key: `${path}:${Date.now()}`,
          langCode: "fr-FR",
          theme: getTheme(),
          UIOptions: { canvasActions: { toggleTheme: true } },
          initialData: { elements: scene.elements, appState: scene.appState, files: scene.files, scrollToContent: true },
          excalidrawAPI: (editorApi) => (api = editorApi),
          onChange,
        }),
      );
    },

    unmount() {
      api = null;
      root.render(null);
    },

    get mounted() {
      return api !== null;
    },

    serialize: () => serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local"),

    emptyDrawing: () => serializeAsJSON([], {}, {}, "local"),

    // An SVG preview of a drawing's content, or null when it has nothing visible.
    async renderPreview(json) {
      const scene = await parse(json);
      const elements = scene.elements.filter((el) => !el.isDeleted);
      if (!elements.length) return null;
      return exportToSvg({
        elements,
        appState: { ...scene.appState, exportBackground: false },
        files: scene.files,
        exportPadding: 8,
        skipInliningFonts: true, // the page already loads the editor's fonts
      });
    },
  };
}
