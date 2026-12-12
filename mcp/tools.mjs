// What an assistant can do with the drawings: read them, and add diagrams, slides and notes.
import { diagram, emptyScene, slide, slidesOf, summarize, bottom, quoted, WARNING } from "./scene.mjs";

const MAX_NODES = 60;
const MAX_FILES_SEARCHED = 60;

function drawingPath(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("path is required, like \"plans/roof.excalidraw\".");
  const path = input.trim().endsWith(".excalidraw") ? input.trim() : `${input.trim()}.excalidraw`;
  const segments = path.split("/");
  if (path.length > 200 || path.startsWith("/") || segments.some((s) => !s || s === ".." || s.startsWith("."))) throw new Error("That path is not allowed: use a plain relative path, no hidden folders.");
  return path;
}

const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const list = (value, name, max) => {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new Error(`${name} must be a list of 1 to ${max} items.`);
  return value;
};
const string = (value, name, max = 200) => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${name} must be a non-empty text of at most ${max} characters.`);
  return value.trim();
};

/** @param {ReturnType<import("./github.mjs").createRepo>} repo */
export function createTools(repo) {
  async function open(path) {
    const file = await repo.read(path);
    if (!file) throw new Error(`No drawing at ${path}.`);
    let scene;
    try {
      scene = JSON.parse(file.text);
    } catch {
      throw new Error(`${path} is not a readable drawing.`);
    }
    if (!Array.isArray(scene.elements)) throw new Error(`${path} is not an Excalidraw drawing.`);
    return { scene, sha: file.sha };
  }

  async function change(path, message, edit) {
    const { scene, sha } = await open(path);
    const result = edit(scene);
    await repo.write(path, JSON.stringify(scene), sha, message);
    return result;
  }

  const defs = [
    {
      name: "list_drawings",
      description: "List the drawings stored in the Skizz repository (paths ending in .excalidraw).",
      inputSchema: { type: "object", properties: {} },
      run: async () => text((await repo.paths()).filter((p) => p.endsWith(".excalidraw") && !p.split("/").some((s) => s.startsWith(".")))),
    },
    {
      name: "read_drawing",
      description: "Read a drawing: how many elements it has, every text in it, and its slides (frames) with their speaker notes.",
      inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      run: async ({ path }) => text(summarize((await open(drawingPath(path))).scene)),
    },
    {
      name: "create_drawing",
      description: "Create an empty drawing. Fails if the path is already taken.",
      inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      run: async ({ path }) => {
        const where = drawingPath(path);
        if (await repo.read(where)) throw new Error(`${where} already exists.`);
        await repo.write(where, JSON.stringify(emptyScene()), undefined, `create ${where} (assistant)`);
        return text(`Created ${where}.`);
      },
    },
    {
      name: "add_diagram",
      description: "Add a flowchart to a drawing, under what is already there. Give nodes ({id, label}) and edges ({from, to}); the layout is automatic. direction is TD (top to bottom, default) or LR (left to right).",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string" },
          nodes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id", "label"] } },
          edges: { type: "array", items: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] } },
          direction: { type: "string", enum: ["TD", "LR"] },
        },
        required: ["path", "nodes"],
      },
      run: async ({ path, nodes, edges = [], direction = "TD" }) => {
        const where = drawingPath(path);
        const clean = list(nodes, "nodes", MAX_NODES).map((n) => ({ id: string(n?.id, "node id", 40), label: string(n?.label, "node label", 80) }));
        if (new Set(clean.map((n) => n.id)).size !== clean.length) throw new Error("Node ids must be different from each other.");
        const links = (Array.isArray(edges) ? edges : []).slice(0, MAX_NODES * 3).map((e) => ({ from: String(e?.from), to: String(e?.to) }));
        const added = await change(where, `add a diagram to ${where} (assistant)`, (scene) => {
          const made = diagram(clean, links, direction === "LR" ? "LR" : "TD", bottom(scene.elements));
          scene.elements.push(...made);
          return made.length;
        });
        return text(`Added a diagram of ${clean.length} nodes (${added} elements) to ${where}.`);
      },
    },
    {
      name: "add_slide",
      description: "Add a slide (a 16:9 frame after the last one) with a title, bullet points and optional speaker notes.",
      inputSchema: { type: "object", properties: { path: { type: "string" }, title: { type: "string" }, bullets: { type: "array", items: { type: "string" } }, notes: { type: "string" } }, required: ["path", "title"] },
      run: async ({ path, title, bullets = [], notes = "" }) => {
        const where = drawingPath(path);
        const heading = string(title, "title", 80);
        const points = (Array.isArray(bullets) ? bullets : []).slice(0, 6).map((b) => string(b, "bullet", 120));
        const number = await change(where, `add the slide "${heading}" to ${where} (assistant)`, (scene) => {
          scene.elements.push(...slide(scene.elements, heading, points, String(notes).slice(0, 5000)));
          return slidesOf(scene.elements).length;
        });
        return text(`Added slide ${number} "${heading}" to ${where}.`);
      },
    },
    {
      name: "set_slide_notes",
      description: "Set the speaker notes of a slide, found by its number (1 is the first) or its name.",
      inputSchema: { type: "object", properties: { path: { type: "string" }, slide: { type: ["integer", "string"] }, notes: { type: "string" } }, required: ["path", "slide", "notes"] },
      run: async ({ path, slide: which, notes }) => {
        const where = drawingPath(path);
        const done = await change(where, `set notes in ${where} (assistant)`, (scene) => {
          const frames = slidesOf(scene.elements);
          const frame = typeof which === "number" ? frames[which - 1] : frames.find((f) => f.name === which);
          if (!frame) return null;
          frame.customData = { ...frame.customData, notes: String(notes).slice(0, 5000) };
          frame.version += 1;
          return frame.name || `slide ${frames.indexOf(frame) + 1}`;
        });
        if (!done) throw new Error("No such slide in this drawing.");
        return text(`Notes set on ${done}.`);
      },
    },
    {
      name: "search_text",
      description: "Find drawings whose texts or slide names contain a word (looks at up to 60 drawings).",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      run: async ({ query }) => {
        const needle = string(query, "query", 100).toLowerCase();
        const paths = (await repo.paths()).filter((p) => p.endsWith(".excalidraw") && !p.split("/").some((s) => s.startsWith("."))).slice(0, MAX_FILES_SEARCHED);
        const found = [];
        for (const path of paths) {
          const file = await repo.read(path);
          let scene;
          try { scene = JSON.parse(file.text); } catch { continue; }
          const lines = (scene.elements ?? []).filter((e) => !e.isDeleted).flatMap((e) => [e.text, e.name, e.customData?.notes]).filter((l) => typeof l === "string" && l.toLowerCase().includes(needle));
          if (lines.length) found.push({ path, matches: lines.slice(0, 3).map((l) => quoted(l, 200)) });
        }
        return text(found.length ? { warning: WARNING, found } : "Nothing found.");
      },
    },
  ];

  return {
    definitions: defs.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    async call(name, args) {
      const tool = defs.find((d) => d.name === name);
      if (!tool) return null;
      try {
        return await tool.run(args ?? {});
      } catch (err) {
        return { ...text(err.message), isError: true };
      }
    },
  };
}
