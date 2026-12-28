// Makes a PDF file that is a few kilobytes small and unpacks to 4 GB, for testing that such a file ends only the
// process that reads it. Never commit it and never leave it lying around: write it into a temporary
// folder and delete it after the test, because a virus scanner, a file preview or a search index would unpack it.
//
// It holds no script, no link and no exploit. Its one page is valid: a line of text and then only spaces, which mean
// nothing in a page's content, packed twice. Nothing here ever holds the 4 GB: the packed form of one
// megabyte of spaces is repeated.

import { constants, deflateRawSync, deflateSync } from "node:zlib";

const MIB = 1024 * 1024;

/** zlib's checksum (Adler-32) of `start` followed by `count` spaces. */
function checksum(start, count) {
  const prime = 65521n;
  let a = 1n;
  let b = 0n;
  for (const byte of start) {
    a = (a + BigInt(byte)) % prime;
    b = (b + a) % prime;
  }
  const n = BigInt(count);
  b = (b + n * a + (32n * n * (n + 1n)) / 2n) % prime;
  a = (a + 32n * n) % prime;
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(Number(b * 65536n + a));
  return sum;
}

/** The file's bytes. `mebibytes`: how much the page unpacks to. */
export function hostilePdf(mebibytes = 4096) {
  const start = Buffer.from(
    `BT /F1 14 Tf 60 760 Td (Hostile test file: this page unpacks to ${mebibytes} MB.) Tj ET\n`,
  );
  // After a full flush a part refers to nothing before it, so the same part can follow itself.
  const part = (data) => deflateRawSync(data, { level: 9, finishFlush: constants.Z_FULL_FLUSH });
  const spaces = part(Buffer.alloc(MIB, " "));
  const inner = Buffer.concat([
    Buffer.from([0x78, 0xda]),
    part(start),
    ...Array.from({ length: mebibytes }, () => spaces),
    Buffer.from([0x03, 0x00]),
    checksum(start, mebibytes * MIB),
  ]);
  const content = deflateSync(inner, { level: 9 });
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} /Filter [/FlateDecode /FlateDecode] >>\nstream\n${content.toString("latin1")}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const places = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const table = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${places.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
