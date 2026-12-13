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
 * @property {() => { id: string, name: string | null, number: number, version: number }[]} slides   The frames, in reading order.
 * @property {(id: string, options?: { animate: boolean }) => void} showSlide
 * @property {(on: boolean) => void} setPresenting   Read-only and bare while presenting.
 * @property {(id: string, options?: { type?: "svg" | "jpeg", width?: number }) => Promise<SVGSVGElement | { jpeg: Uint8Array, width: number, height: number }>} renderSlide
 * @property {() => Promise<Uint8Array>} slidesPdf   The slides as a PDF file.
 * @property {() => Promise<Uint8Array>} slidesPptx   The slides, with their notes, as a PowerPoint file.
 * @property {(id: string, notes: string) => void} setSlideNotes
 * @property {(id: string, name: string) => void} renameSlide
 * @property {(id: string, by: number) => void} moveSlide
 * @property {() => object} readForEdit   Short public descriptors plus the private scope needed to validate the answer.
 * @property {(ops: object[], scope?: object) => void} applyEdits   An atomic, undoable retouch of unchanged assistant elements.
 */
