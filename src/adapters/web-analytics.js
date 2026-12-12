// Cloudflare Web Analytics (page views, no cookie, no identifier), added only when the browser does not ask
// not to be tracked: Do Not Track and Global Privacy Control are obeyed here as for our own counting.
// The site token is public by design: it names the site in every page that carries the snippet.
export const BEACON = { src: "https://static.cloudflareinsights.com/beacon.min.js", token: "77aac91c12554e8dad5358fe783ae8e7" };

/** @param {{ doNotTrack: boolean, document?: Document }} options */
export function startWebAnalytics({ doNotTrack, document = globalThis.document }) {
  if (doNotTrack) return false;
  const script = document.createElement("script");
  script.type = "module";
  script.src = BEACON.src;
  script.setAttribute("data-cf-beacon", JSON.stringify({ token: BEACON.token }));
  document.head.append(script);
  return true;
}
