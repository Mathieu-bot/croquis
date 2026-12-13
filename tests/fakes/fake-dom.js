// Just enough of a page for the screens built in script: elements by id, children, attributes and events.
// No layout and no styles: what is seen is checked by eye.

function element(tag = "div") {
  const attributes = new Map();
  const listeners = {};
  const classes = new Set();
  const node = {
    tagName: tag, className: "", children: [], hidden: false, disabled: false, value: "", style: { setProperty: () => {} }, dataset: {}, offsetWidth: 0, offsetHeight: 0,
    classList: { toggle: (name, on) => ((on ?? !classes.has(name)) ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) },
    get childNodes() { return node.children; },
    set textContent(text) { node.children = [String(text)]; },
    get textContent() { return node.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
    append: (...added) => node.children.push(...added),
    replaceChildren: (...added) => (node.children = added),
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: (name) => attributes.get(name) ?? null,
    removeAttribute: (name) => attributes.delete(name),
    addEventListener: (type, run) => (listeners[type] ??= []).push(run),
    removeEventListener: () => {},
    fire(type, event = {}) {
      for (const run of listeners[type] ?? []) run({ target: node, preventDefault: () => {}, stopPropagation: () => {}, ...event });
      node[`on${type}`]?.(event);
    },
    click: () => node.fire("click"),
    requestSubmit: () => node.fire("submit"),
    showModal: () => (node.open = true),
    close() { node.open = false; node.fire("close"); },
    focus: () => {},
    before: () => {},
    dispatchEvent: (event) => node.fire(event.type, event),
    closest: () => node,
    selectedOptions: [],
    select: () => {},
    /** Every element below matching `selector`: a tag or a `.class`. */
    querySelectorAll(selector) {
      const matches = (c) => (selector.startsWith(".") ? c.className.split(" ").includes(selector.slice(1)) : c.tagName === selector);
      return node.children.filter((c) => typeof c !== "string").flatMap((c) => [...(matches(c) ? [c] : []), ...c.querySelectorAll(selector)]);
    },
    querySelector: (selector) => node.querySelectorAll(selector)[0] ?? null,
  };
  return node;
}

/** Puts a fresh page in the globals. */
export function installFakeDom() {
  const byId = new Map();
  const kept = new Map();
  const document = element("document");
  Object.assign(document, {
    hidden: false,
    createElement: element,
    createElementNS: (namespace, tag) => element(tag),
    getElementById: (id) => byId.get(id) ?? byId.set(id, element()).get(id),
  });
  globalThis.document = document;
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  const windowListeners = {};
  globalThis.window = {
    innerWidth: 1280, innerHeight: 720,
    addEventListener: (type, run) => (windowListeners[type] ??= []).push(run),
    removeEventListener() {},
    fire: (type, event = {}) => (windowListeners[type] ?? []).forEach((run) => run(event)),
  };
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  return { $: (id) => document.getElementById(id), document };
}
