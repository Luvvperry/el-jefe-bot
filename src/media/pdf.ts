/**
 * Escritor mínimo de PDF (sin dependências): una página por imagen JPEG.
 * Cada imagen vira un XObject DCTDecode; la página tiene el tamanho de la imagen
 * (limitado a 1200 pt de lado maior, mantendo a proporção).
 * Puro y testável: recibe los JPEGs y devuelve el Buffer del PDF.
 */

export interface PdfPageImage {
  buffer: Buffer;
  width: number;
  height: number;
}

const MAX_SIDE_PT = 1200;

export function buildPdfFromJpegs(images: PdfPageImage[]): Buffer {
  if (images.length === 0) throw new Error('Sin páginas para el PDF.');
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: string | Buffer): void => {
    const b = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    chunks.push(b);
    length += b.length;
  };

  // Objetos: 1 = Catalog, 2 = Pages; por página i: Page=3+3i, Contents=4+3i, Image=5+3i.
  const kids = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  push('%PDF-1.4\n');
  offsets[1] = length;
  push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = length;
  push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>\nendobj\n`);

  images.forEach((img, i) => {
    const pageObj = 3 + i * 3;
    const contentObj = 4 + i * 3;
    const imageObj = 5 + i * 3;
    const scale = Math.min(1, MAX_SIDE_PT / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const content = `q\n${w} 0 0 ${h} 0 0 cm\n/Im${i} Do\nQ\n`;

    offsets[pageObj] = length;
    push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
        `/Resources << /XObject << /Im${i} ${imageObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    offsets[contentObj] = length;
    push(`${contentObj} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);
    offsets[imageObj] = length;
    push(
      `${imageObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.buffer.length} >>\nstream\n`,
    );
    push(img.buffer);
    push('\nendstream\nendobj\n');
  });

  const xrefPos = length;
  const totalObjects = 2 + images.length * 3;
  push(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= totalObjects; n++) {
    push(`${String(offsets[n] ?? 0).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
