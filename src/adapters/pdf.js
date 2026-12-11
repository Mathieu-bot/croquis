// A PDF made of one picture per page, written by hand: no library for a format this small.
const WIDTH = 960; // points; the height follows each picture's shape
const text = (value) => new TextEncoder().encode(value);

/**
 * @param {{ jpeg: Uint8Array, width: number, height: number }[]} pages   JPEG files and their size in pixels
 * @returns {Uint8Array}
 */
export function buildPdf(pages) {
  const parts = [];
  const offsets = []; // where each numbered object starts
  let length = 0;
  const put = (...chunks) => {
    for (const chunk of chunks) {
      const bytes = typeof chunk === "string" ? text(chunk) : chunk;
      parts.push(bytes);
      length += bytes.length;
    }
  };
  const object = (number, ...body) => {
    offsets[number] = length;
    put(`${number} 0 obj\n`, ...body, "\nendobj\n");
  };

  put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((page, i) => {
    const id = 3 + i * 3;
    const height = Math.max(1, Math.round((WIDTH * page.height) / page.width));
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${height}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`, page.jpeg, "\nendstream");
    const draw = `q ${WIDTH} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    object(id + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });

  const count = 3 + pages.length * 3;
  const table = length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`, ...Array.from({ length: count - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, "0")} 00000 n \n`));
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);

  const file = new Uint8Array(length);
  let at = 0;
  for (const bytes of parts) (file.set(bytes, at), (at += bytes.length));
  return file;
}
