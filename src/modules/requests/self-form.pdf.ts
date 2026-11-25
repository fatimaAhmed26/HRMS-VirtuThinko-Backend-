// Blank forms the employee downloads, fills in (by hand or on screen) and sends to HR:
// bank account change, personal details change and reimbursement claim. Details HR already holds are filled in.
import PDFDocument from 'pdfkit';
import { pdfToBuffer } from '../../utils/pdf';
import { FONT, FONT_BOLD, LETTER_LEFT as LEFT, LETTER_RIGHT as RIGHT, useLetterhead } from '../../utils/letterhead';

type Doc = InstanceType<typeof PDFDocument>;

export type FormCode = 'BANK_CHANGE' | 'DETAILS_CHANGE' | 'REIMBURSEMENT';

export const FORM_TITLES: Record<FormCode, string> = {
  BANK_CHANGE: 'Bank account change',
  DETAILS_CHANGE: 'Personal details change',
  REIMBURSEMENT: 'Reimbursement claim',
};

export interface FormEmployee {
  employeeName: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  nationality: string;
  cprNumber: string;
  bankName: string;
}

const SIZE = 11;
const ROW = 24;
const WIDTH = RIGHT - LEFT;

// Bordered table. An empty cell is a box to fill in.
function table(doc: Doc, headers: string[] | null, rows: string[][], widths: number[]) {
  const xs: number[] = [];
  widths.reduce((x, w, i) => { xs[i] = x; return x + w; }, LEFT);
  let y = doc.y;
  const row = (cells: string[], bold: boolean) => {
    cells.forEach((text, i) => {
      doc.lineWidth(0.5).strokeColor('#000000').rect(xs[i], y, widths[i], ROW).stroke();
      if (text) doc.font(bold ? FONT_BOLD : FONT).fontSize(SIZE).text(text, xs[i] + 5, y + 7, { width: widths[i] - 10, lineBreak: false });
    });
    y += ROW;
  };
  if (headers) row(headers, true);
  rows.forEach((r) => row(r, false));
  doc.x = LEFT;
  doc.y = y + 12;
}

const blankRows = (count: number, cols: number) => Array.from({ length: count }, () => Array.from({ length: cols }, () => ''));

function para(doc: Doc, text: string) {
  doc.font(FONT).fontSize(SIZE).text(text, LEFT, doc.y, { width: WIDTH, align: 'justify' });
  doc.moveDown(0.8);
}

function signature(doc: Doc) {
  doc.moveDown(1);
  doc.font(FONT).fontSize(SIZE).text('Employee signature: ______________________________          Date: ____________________', LEFT, doc.y, { width: WIDTH, lineBreak: false });
}

export function renderSelfForm(code: FormCode, e: FormEmployee, date: string) {
  return pdfToBuffer((doc) => {
    useLetterhead(doc);
    doc.fillColor('#000000');
    doc.font(FONT_BOLD).fontSize(14).text(FORM_TITLES[code], LEFT, 150, { width: WIDTH, align: 'center' });
    doc.font(FONT).fontSize(10).text(`Prepared ${date}. Fill in the blank boxes, sign, and send this form to HR.`, LEFT, doc.y + 4, { width: WIDTH, align: 'center' });
    doc.y += 18;

    table(doc, null, [
      ['Employee name', e.employeeName],
      ['Employee code', e.employeeCode],
      ['Department', e.department],
      ['Job title', e.jobTitle],
    ], [150, WIDTH - 150]);

    if (code === 'BANK_CHANGE') {
      table(doc, ['New bank details', 'To be filled in'], [
        ['Current bank', e.bankName],
        ['New bank name', ''],
        ['New IBAN', ''],
        ['Account holder name', ''],
        ['Effective from (month and year)', ''],
      ], [210, WIDTH - 210]);
      para(doc, 'I confirm that the new account is in my name. HR will check this form before making the change.');
    }

    if (code === 'DETAILS_CHANGE') {
      table(doc, ['Detail', 'Current', 'New'], [
        ['Full name', e.employeeName, ''],
        ['Nationality', e.nationality, ''],
        ['CPR / ID number', e.cprNumber, ''],
        ['Marital status', '', ''],
        ['Mobile number', '', ''],
        ['Home address', '', ''],
        ['Emergency contact', '', ''],
      ], [170, 140, WIDTH - 310]);
      para(doc, 'Reason for the change:');
      table(doc, null, [['']], [WIDTH]);
      para(doc, 'Attach a copy of any new document that changes, such as a new ID card.');
    }

    if (code === 'REIMBURSEMENT') {
      table(doc, ['Date', 'Description', 'Amount', 'Receipt attached'], blankRows(6, 4), [95, 201, 80, WIDTH - 376]);
      table(doc, null, [['Total claimed', ''], ['Pay to my bank account (IBAN)', '']], [210, WIDTH - 210]);
      para(doc, 'Attach the receipts for each claim.');
    }

    signature(doc);
  }, { margin: 0, info: { Title: `${FORM_TITLES[code]} - ${e.employeeName}` } });
}
