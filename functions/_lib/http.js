// Request and reply helpers shared by the Pages Functions.

export const reply = (status, body, headers = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

// A browser always sends Origin on a write: another site's page carries its own.
export const sameOrigin = (request) => request.headers.get("Origin") === new URL(request.url).origin;

/** The body's bytes, or null when longer than `max` (checked before reading when the length is announced). */
export async function readBytes(request, max) {
  if (Number(request.headers.get("Content-Length") ?? 0) > max) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  return bytes.length > max ? null : bytes;
}

export async function readJson(request, max = 64 * 1024) {
  const bytes = await readBytes(request, max);
  if (!bytes) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}
