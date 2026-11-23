// Builds the signed copy of a document: the employee's signature (and the date) placed on the PDF that was sent.
// The PDF that was sent is never changed. The copy is built from the stored files whenever it is needed.
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Where the employee's signature and date go on the sent PDF, in points from the top-left corner of the page
export interface SignatureSpot {
  page: number; // 0-based page index
  x: number;
  y: number;
  width: number;
  height: number;
  dateX: number;
  dateY: number;
}

export interface SignedCopyInput {
  original: Buffer; // the PDF that was sent for signature
  signature: Buffer; // the signature drawn by the employee (PNG)
  signatureBox: SignatureSpot | null;
  signerName: string;
  signerIp: string | null;
  signedAt: Date;
  documentName: string;
  documentSha256: string;
}

const A4: [number, number] = [595.28, 841.89];

// The standard PDF fonts only cover Latin letters, so typed text is reduced to plain characters
const plain = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7E]/g, '?');

function formatDate(d: Date) {
  return d.toLocaleString('en-GB', { timeZone: 'Asia/Bahrain', dateStyle: 'medium', timeStyle: 'short' });
}

export async function buildSignedCopy(input: SignedCopyInput): Promise<Buffer> {
  const pdf = await PDFDocument.load(input.original);
  const signature = await pdf.embedPng(input.signature);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const when = formatDate(input.signedAt);

  if (input.signatureBox && input.signatureBox.page < pdf.getPageCount()) {
    // the signature line and the date line of the document
    const box = input.signatureBox;
    const page = pdf.getPage(box.page);
    const top = page.getHeight();
    page.drawImage(signature, { x: box.x, y: top - box.y - box.height, width: box.width, height: box.height });
    page.drawText(when, { x: box.dateX, y: top - box.dateY - 9, size: 8, font });
  } else {
    // a document without a marked place gets a signature page at the end
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const page = pdf.addPage(A4);
    const left = 50;
    let y = A4[1] - 80;
    const line = (text: string, size = 10, f = font) => {
      page.drawText(text, { x: left, y, size, font: f });
      y -= size + 8;
    };
    line('Electronic signature', 14, bold);
    y -= 6;
    line(`Document: ${plain(input.documentName)}`);
    line(`Signed by: ${plain(input.signerName)}`);
    line(`Signed on: ${when}`);
    line(`IP address: ${input.signerIp ?? 'not recorded'}`);
    line(`Document fingerprint (SHA-256): ${input.documentSha256}`, 8);
    y -= 12;
    const width = 200;
    const height = (signature.height / signature.width) * width;
    page.drawImage(signature, { x: left, y: y - height, width, height });
  }

  return Buffer.from(await pdf.save());
}
