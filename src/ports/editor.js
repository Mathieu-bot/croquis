// The editor port: what the app needs from the embedded drawing editor (src/adapters/editor.js).

/**
 * @typedef {object} Scene   A parsed drawing, as the editor loads it.
 *
 * @typedef {object} Editor
 * @property {(json: string) => Promise<Scene>} parse
 * @property {(path: string, scene: Scene) => void} mount   Shows the drawing; changes are reported to the app.
 * @property {() => void} unmount
 * @property {boolean} mounted
 * @property {() => string} serialize   The mounted drawing as file content.
 * @property {() => Promise<string>} emptyDrawing   File content of a new, empty drawing.
 */
