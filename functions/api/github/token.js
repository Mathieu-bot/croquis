// POST /api/github/token on skizz.pages.dev (a Cloudflare Pages Function).
// Exchanges a GitHub sign-in code, or renews a session, with the GitHub App's client secret, which the
// browser must never see (D6). It returns the tokens to the page and keeps and logs none of them (F8).
// Body: { "code": "..." } or { "refresh_token": "..." }.
// With TICKET_SECRET set it also returns a signed ticket naming the user, for our other routes (D10).
import { signTicket } from "../../_lib/ticket.js";

const CLIENT_ID = "Iv23liOY7XXrUC9H2OIf"; // public identifier of the "Skizz App" GitHub App
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

// Who the new token belongs to, signed. Sign-in never fails for the lack of it.
async function ticketFor(token, secret) {
  if (!secret) return undefined;
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "skizz" },
    });
    const user = await res.json();
    return Number.isInteger(user?.id) ? await signTicket(secret, user) : undefined;
  } catch {
    return undefined;
  }
}

export async function onRequestPost({ request, env }) {
  // Only the Skizz page itself may ask: a request from another site carries its own Origin.
  if (request.headers.get("Origin") !== new URL(request.url).origin) return reply(403, { error: "forbidden_origin" });
  if (!env.GITHUB_CLIENT_SECRET) return reply(500, { error: "server_not_configured" });

  let body;
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "bad_request" });
  }
  const grant =
    typeof body?.code === "string" && body.code ? { code: body.code }
    : typeof body?.refresh_token === "string" && body.refresh_token ? { grant_type: "refresh_token", refresh_token: body.refresh_token }
    : null;
  if (!grant) return reply(400, { error: "bad_request" });

  let data;
  try {
    const res = await fetch(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "skizz" },
      body: JSON.stringify({ client_id: CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...grant }),
    });
    data = await res.json();
  } catch {
    return reply(502, { error: "github_unreachable" });
  }
  // GitHub answers 200 with { error } for a used, expired or unknown code or renewal token.
  if (!data?.access_token) return reply(401, { error: data?.error ?? "exchange_failed" });
  const { access_token, expires_in, refresh_token, refresh_token_expires_in } = data;
  const ticket = await ticketFor(access_token, env.TICKET_SECRET);
  return reply(200, { access_token, expires_in, refresh_token, refresh_token_expires_in, ticket });
}
