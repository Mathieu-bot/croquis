// A QR code as an SVG element, from the small MIT library qrcode-generator (pinned, loaded when first needed).
const QR_URL = "https://esm.sh/qrcode-generator@1.4.4";
const NS = "http://www.w3.org/2000/svg";

export async function qrCode(text) {
  const { default: qrcode } = await import(QR_URL);
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const margin = 2;
  let squares = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) squares += `M${x + margin} ${y + margin}h1v1h-1z`;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size + margin * 2} ${size + margin * 2}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  const background = document.createElementNS(NS, "rect");
  background.setAttribute("width", "100%");
  background.setAttribute("height", "100%");
  background.setAttribute("fill", "#fff"); // a code needs a light ground, in the dark theme too
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", squares);
  path.setAttribute("fill", "#000");
  svg.append(background, path);
  return svg;
}
