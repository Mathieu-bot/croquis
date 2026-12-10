// Downloads a library from Excalidraw's public catalog, and from nowhere else: the address comes from a link.
import { UserError } from "../domain/errors.js";

const CATALOG = "https://libraries.excalidraw.com";

export async function downloadLibrary(url) {
  if (new URL(url).origin !== CATALOG) throw new UserError("error.badLink");
  const res = await fetch(url);
  if (!res.ok) throw Object.assign(new Error(`library catalog ${res.status}`), { status: res.status });
  return res.text();
}
