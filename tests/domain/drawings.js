// Small drawings for the merge tests.
export const el = (id, version = 1, extra = {}) => ({ id, version, versionNonce: 1, ...extra });
export const ids = (elements) => elements.map((e) => e.id);
export const drawing = (...elements) =>
  JSON.stringify({ type: "excalidraw", version: 2, elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} }, null, 2);
