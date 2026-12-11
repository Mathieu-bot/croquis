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

/**
 * What drawing together needs besides (src/app/live.js and the sync engine's merges).
 * @typedef {object} LiveEditor
 * @property {() => Promise<void>} ready   resolves once the mounted drawing can be read and changed
 * @property {() => object[]} elements   the scene's elements, deleted ones included
 * @property {() => Record<string, object>} files   its pictures
 * @property {(elements: object[], files: object) => void} applyRemote   takes in someone else's changes
 * @property {(json: string) => void} applyDrawing   shows a merged version of the open drawing
 * @property {(people: Map<string, object>) => void} setCollaborators   their pointers and names
 */
