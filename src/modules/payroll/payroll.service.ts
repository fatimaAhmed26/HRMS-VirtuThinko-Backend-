import { Prisma } from '@prisma/client';
import { PassThrough } from 'stream';
import prisma from '../../config/prisma';
import { HttpError } from '../../utils/httpError';
import { logAudit } from '../../utils/audit';
import { decrypt } from '../../utils/crypto';
import { mailConfigured, sendMail } from '../../utils/mailer';
import { getCompany } from '../../utils/settings';
import type { AuthUser } from '../../types/express';
import { calculatePayslip } from './payroll.calc';
import { periodLabel, periodRange } from './payroll.rules';
import { writePayslipPdf, type PayslipPdfData } from './payslip.pdf';
import type { CreateItemInput, CreateItemTypeInput, ListItemsQuery, ListRunsQuery, UpdateItemInput } from './payroll.schema';

type Ip = string | null;

// ───────────── payroll runs ─────────────

// Only employees of this entity (BH or SA) are included. Interns have no salary, so they are not paid through payroll.
async function computeLines(period: string, entity: string) {
  const { end } = periodRange(period);
  const employees = await prisma.employee.findMany({
    where: {
      status: 'active',
      country: entity,
      AND: [
        { OR: [{ hireDate: null }, { hireDate: { lte: end } }] },
        { OR: [{ employmentType: null }, { employmentType: { not: 'Intern' } }] },
      ],
    },
    select: { id: true, employeeCode: true, firstName: true, lastName: true },
    orderBy: { id: 'asc' },
  });

  const payslips: Prisma.PayslipUncheckedCreateInput[] = [];
  const warnings: { employeeId: number; employee: string; message: string; skipped: boolean; tag?: string }[] = [];
  for (const e of employees) {
    const label = `${e.employeeCode} ${e.firstName} ${e.lastName}`;
    const r = await calculatePayslip(e.id, period);
    if (!r.ok) {
      warnings.push({ employeeId: e.id, employee: label, message: r.reason, skipped: true, tag: r.tag });
      continue;
    }
    payslips.push({ ...r.payslip, runId: 0 });
    r.warnings.forEach((w) => warnings.push({ employeeId: e.id, employee: label, message: w, skipped: false }));
  }
  return { payslips, warnings };
}

export async function createRun(period: string, entity: string, user: AuthUser, ip: Ip) {
  if (await prisma.payrollRun.findUnique({ where: { period_entity: { period, entity } } })) {
    throw new HttpError(409, `A ${entity} payroll run for ${period} already exists`);
  }
  const { payslips, warnings } = await computeLines(period, entity);

  const run = await prisma.$transaction(async (tx) => {
    const r = await tx.payrollRun.create({
      data: { period, entity, createdByUserId: user.id, warnings: warnings as unknown as Prisma.InputJsonValue },
    });
    await tx.payslip.createMany({ data: payslips.map((p) => ({ ...p, runId: r.id })) });
    await logAudit({ actorUserId: user.id, action: 'payroll.create', entity: 'PayrollRun', entityId: r.id,
      changes: { period, entity, employees: payslips.length, warnings: warnings.length }, ip }, tx);
    return r;
  });
  return getRun(run.id);
}

// Re-read contracts, items and leave (only while in draft)
export async function recalculate(id: number, user: AuthUser, ip: Ip) {
  const run = await findRun(id);
  if (run.status !== 'draft') throw new HttpError(400, 'Only draft payroll can be recalculated - return it to draft first');
  const { payslips, warnings } = await computeLines(run.period, run.entity);

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.payrollRun.updateMany({ where: { id, status: 'draft' }, data: { warnings: warnings as unknown as Prisma.InputJsonValue } });
    if (count === 0) throw new HttpError(409, 'This payroll was just changed by someone else. Refresh and try again.');
    // invoice numbers are typed by HR, not calculated, so they survive a recalculation
    const invoices = new Map(
      (await tx.payslip.findMany({ where: { runId: id, invoiceNumber: { not: null } }, select: { employeeId: true, invoiceNumber: true } }))
        .map((s) => [s.employeeId, s.invoiceNumber])
    );
    await tx.payslip.deleteMany({ where: { runId: id } });
    await tx.payslip.createMany({ data: payslips.map((p) => ({ ...p, runId: id, invoiceNumber: invoices.get(p.employeeId) ?? p.invoiceNumber ?? null })) });
    await logAudit({ actorUserId: user.id, action: 'payroll.recalculate', entity: 'PayrollRun', entityId: id,
      changes: { employees: payslips.length }, ip }, tx);
  });
  return getRun(id);
}

async function findRun(id: number) {
  const run = await prisma.payrollRun.findUnique({ where: { id } });
  if (!run) throw new HttpError(404, 'Payroll run not found');
  return run;
}

async function totalsFor(runIds: number[]) {
  const rows = await prisma.payslip.groupBy({
    by: ['runId', 'currency'],
    where: { runId: { in: runIds } },
    _count: { _all: true },
    _sum: { grossSalary: true, totalDeductions: true, netSalary: true },
  });
  return rows.map((r) => ({
    runId: r.runId, currency: r.currency, employees: r._count._all,
    gross: r._sum.grossSalary, deductions: r._sum.totalDeductions, net: r._sum.netSalary,
  }));
}

export async function listRuns(q: ListRunsQuery = {}, entities: string[] = ['BH', 'SA']) {
  const runs = await prisma.payrollRun.findMany({
    where: { entity: q.entity ?? { in: entities }, period: q.period },
    orderBy: [{ period: 'desc' }, { entity: 'asc' }],
  });
  const totals = await totalsFor(runs.map((r) => r.id));
  return runs.map((r) => ({ ...r, totals: totals.filter((t) => t.runId === r.id).map(({ runId: _, ...t }) => t) }));
}

export async function getRun(id: number) {
  const run = await findRun(id);
  const payslips = await prisma.payslip.findMany({
    where: { runId: id },
    select: { id: true, employeeId: true, employeeCode: true, employeeName: true, department: true, currency: true,
      grossSalary: true, totalDeductions: true, netSalary: true },
    orderBy: { employeeCode: 'asc' },
  });
  const totals = (await totalsFor([id])).map(({ runId: _, ...t }) => t);
  return { ...run, totals, payslips };
}

// Status workflow: draft -> under_review -> approved -> processed -> paid  (return: back to draft)
const TRANSITIONS = {
  submit: { from: ['draft'], to: 'under_review' },
  approve: { from: ['under_review'], to: 'approved' },
  return: { from: ['under_review', 'approved'], to: 'draft' },
  process: { from: ['approved'], to: 'processed' },
  pay: { from: ['processed'], to: 'paid' },
} as const;
export type RunAction = keyof typeof TRANSITIONS;

export async function transition(id: number, action: RunAction, comment: string | undefined, user: AuthUser, ip: Ip) {
  const run = await findRun(id);
  const rule = TRANSITIONS[action];
  if (!(rule.from as readonly string[]).includes(run.status)) {
    throw new HttpError(400, `Cannot ${action} a payroll that is ${run.status}`);
  }

  const data: Prisma.PayrollRunUpdateInput = {};
  if (action === 'submit') {
    const count = await prisma.payslip.count({ where: { runId: id } });
    if (count === 0) throw new HttpError(400, 'Payroll has no employees');
    data.status = 'under_review';
  }
  if (action === 'approve') {
    // separation of duties: whoever created, recalculated or submitted this payroll cannot approve it
    const prepared = run.createdByUserId === user.id || (await prisma.auditLog.count({
      where: { entity: 'PayrollRun', entityId: String(id), actorUserId: user.id, action: { in: ['payroll.create', 'payroll.recalculate', 'payroll.submit'] } },
    })) > 0;
    if (prepared) throw new HttpError(403, 'You cannot approve a payroll you prepared');
    Object.assign(data, { status: 'approved', approvedByUserId: user.id, approvedAt: new Date() });
  }
  if (action === 'return') Object.assign(data, { status: 'draft', approvedByUserId: null, approvedAt: null });
  if (action === 'process') Object.assign(data, { status: 'processed', processedAt: new Date() });
  if (action === 'pay') Object.assign(data, { status: 'paid', paidAt: new Date() });

  await prisma.$transaction(async (tx) => {
    // the status in the WHERE clause stops a double click approving or paying twice
    const { count } = await tx.payrollRun.updateMany({ where: { id, status: run.status }, data: data as Prisma.PayrollRunUpdateManyMutationInput });
    if (count === 0) throw new HttpError(409, 'This payroll was just changed by someone else. Refresh and try again.');
    await logAudit({ actorUserId: user.id, action: `payroll.${action}`, entity: 'PayrollRun', entityId: id,
      changes: { status: { from: run.status, to: data.status as string }, comment: comment ?? null }, ip }, tx);
  });
  return getRun(id);
}

export async function deleteRun(id: number, user: AuthUser, ip: Ip) {
  const run = await findRun(id);
  if (run.status !== 'draft') throw new HttpError(400, 'Only draft payroll can be deleted');
  await prisma.$transaction(async (tx) => {
    await tx.payrollRun.delete({ where: { id } });
    await logAudit({ actorUserId: user.id, action: 'payroll.delete', entity: 'PayrollRun', entityId: id, changes: { period: run.period, entity: run.entity }, ip }, tx);
  });
}

// FR-4.4: bank transfer file (CSV) - only once approved
export async function bankFile(id: number, user: AuthUser, ip: Ip) {
  const run = await findRun(id);
  if (!['approved', 'processed', 'paid'].includes(run.status)) throw new HttpError(400, 'Payroll must be approved first');
  const slips = await prisma.payslip.findMany({
    where: { runId: id },
    include: { employee: { select: { bankName: true, bankAccountNumber: true } } },
    orderBy: { employeeCode: 'asc' },
  });

  // a leading = + - @ (or tab/CR) would make Excel run the cell as a formula, so it is prefixed with '
  const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const csv = (v: string) => quote(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const lines = ['EmployeeCode,EmployeeName,BankName,IBAN,Currency,NetAmount'];
  const missing: string[] = [];
  for (const s of slips) {
    const iban = s.employee.bankAccountNumber ? decrypt(s.employee.bankAccountNumber) : '';
    if (!iban) missing.push(s.employeeCode);
    lines.push([...[s.employeeCode, s.employeeName, s.employee.bankName ?? '', iban, s.currency].map(csv), quote(s.netSalary.toFixed())].join(','));
  }
  await logAudit({ actorUserId: user.id, action: 'payroll.bank_export', entity: 'PayrollRun', entityId: id,
    changes: { employees: slips.length, missingBankDetails: missing }, ip });
  return { filename: `payroll-${run.entity}-${run.period}-bank.csv`, content: lines.join('\r\n') + '\r\n', missing };
}

// ───────────── payslips ─────────────

// HR and payroll only  the route requires payroll:view
// Payslip history for the employee profile (HR / payroll only)
export async function employeePayslips(employeeId: number) {
  return prisma.payslip.findMany({
    where: { employeeId },
    select: { id: true, currency: true, grossSalary: true, netSalary: true, run: { select: { period: true, status: true } } },
    orderBy: { run: { period: 'desc' } },
    take: 36,
  });
}

export async function getPayslip(id: number) {
  const slip = await prisma.payslip.findUnique({ where: { id }, include: { run: { select: { period: true, status: true } } } });
  if (!slip) throw new HttpError(404, 'Payslip not found');
  return slip;
}

// KSA invoice number, typed by HR while the run is still open (draft or under review)
export async function updateInvoiceNumber(id: number, invoiceNumber: string | null, user: AuthUser, ip: Ip) {
  const slip = await prisma.payslip.findUnique({
    where: { id },
    select: { id: true, invoiceNumber: true, run: { select: { status: true } } },
  });
  if (!slip) throw new HttpError(404, 'Payslip not found');
  if (!['draft', 'under_review'].includes(slip.run.status)) {
    throw new HttpError(400, 'Invoice numbers can be changed only before the payroll is approved');
  }
  const value = invoiceNumber?.trim() || null;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.payslip.update({ where: { id }, data: { invoiceNumber: value }, select: { id: true, invoiceNumber: true } });
    await logAudit({ actorUserId: user.id, action: 'payslip.invoice', entity: 'Payslip', entityId: id,
      changes: { invoiceNumber: { from: slip.invoiceNumber, to: value } }, ip }, tx);
    return updated;
  });
}

// ───────────── emailing payslips ─────────────

// The fields the payslip PDF needs (a payslip row with its run period)
type SlipForPdf = {
  employeeCode: string;
  employeeName: string;
  department: string | null;
  jobTitle: string | null;
  currency: string;
  earnings: Prisma.JsonValue;
  deductions: Prisma.JsonValue;
  grossSalary: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netSalary: Prisma.Decimal;
  run: { period: string };
};

export async function payslipPdfInput(slip: SlipForPdf): Promise<PayslipPdfData> {
  return {
    company: await getCompany(),
    period: slip.run.period,
    employeeCode: slip.employeeCode,
    employeeName: slip.employeeName,
    department: slip.department,
    jobTitle: slip.jobTitle,
    currency: slip.currency,
    earnings: slip.earnings as unknown as PayslipPdfData['earnings'],
    deductions: slip.deductions as unknown as PayslipPdfData['deductions'],
    grossSalary: slip.grossSalary.toFixed(),
    totalDeductions: slip.totalDeductions.toFixed(),
    netSalary: slip.netSalary.toFixed(),
    generatedAt: new Date(),
  };
}

// the payslip PDF as a buffer, for an email attachment
function payslipPdfBuffer(data: PayslipPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const out = new PassThrough();
    out.on('data', (chunk: Buffer) => chunks.push(chunk));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);
    writePayslipPdf(data, out);
  });
}

// Emails one payslip (PDF attached) to the employee's work email. Only after the payroll is processed.
async function mailPayslip(slipId: number): Promise<string> {
  const slip = await prisma.payslip.findUnique({
    where: { id: slipId },
    include: {
      run: { select: { period: true, status: true } },
      employee: { select: { email: true, firstName: true } },
    },
  });
  if (!slip) throw new HttpError(404, 'Payslip not found');
  if (!['processed', 'paid'].includes(slip.run.status)) throw new HttpError(400, 'Payslips are emailed once the payroll is processed');

  const pdf = await payslipPdfBuffer(await payslipPdfInput(slip));
  const period = periodLabel(slip.run.period);
  await sendMail({
    to: slip.employee.email,
    subject: `Your payslip for ${period}`,
    text: `Dear ${slip.employee.firstName},\n\nYour payslip for ${period} is attached.\n\nHuman Resources`,
    attachments: [{ filename: `payslip-${slip.run.period}-${slip.employeeCode}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });
  return slip.employeeCode;
}

export async function emailPayslip(id: number, user: AuthUser, ip: Ip) {
  const employeeCode = await mailPayslip(id);
  await logAudit({ actorUserId: user.id, action: 'payslip.email', entity: 'Payslip', entityId: id, changes: { employeeCode }, ip });
}

// Emails every payslip in the run. One failure does not stop the others; the result lists who did not get theirs.
export async function emailRunPayslips(runId: number, user: AuthUser, ip: Ip) {
  const run = await findRun(runId);
  if (!['processed', 'paid'].includes(run.status)) throw new HttpError(400, 'Payslips are emailed once the payroll is processed');
  if (!mailConfigured()) throw new HttpError(500, 'Email is not configured (MAIL_HOST, MAIL_USER and MAIL_PASS in .env)');

  const slips = await prisma.payslip.findMany({ where: { runId }, select: { id: true, employeeCode: true }, orderBy: { employeeCode: 'asc' } });
  const failed: { employeeCode: string; message: string }[] = [];
  let sent = 0;
  for (const s of slips) {
    try {
      await mailPayslip(s.id);
      sent++;
    } catch (err) {
      failed.push({ employeeCode: s.employeeCode, message: err instanceof HttpError ? err.message : 'The email could not be sent' });
    }
  }
  await logAudit({ actorUserId: user.id, action: 'payroll.email_payslips', entity: 'PayrollRun', entityId: runId,
    changes: { sent, failed: failed.map((f) => f.employeeCode) }, ip });
  return { sent, failed };
}

// ───────────── allowance & deduction categories ─────────────

export const listItemTypes = () => prisma.payItemType.findMany({ where: { active: true }, orderBy: [{ kind: 'asc' }, { id: 'asc' }] });

export async function createItemType(input: CreateItemTypeInput, user: AuthUser, ip: Ip) {
  return prisma.$transaction(async (tx) => {
    const t = await tx.payItemType.create({ data: { ...input, contributory: input.contributory ?? false } });
    await logAudit({ actorUserId: user.id, action: 'pay_item_type.create', entity: 'PayItemType', entityId: t.id, changes: input, ip }, tx);
    return t;
  });
}

// ───────────── allowances & deductions per employee ─────────────

const itemInclude = {
  type: { select: { code: true, name: true, kind: true } },
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
} satisfies Prisma.PayItemInclude;

export async function createItem(input: CreateItemInput, user: AuthUser, ip: Ip) {
  const emp = await prisma.employee.findUnique({ where: { id: input.employeeId }, select: { id: true } });
  if (!emp) throw new HttpError(404, 'Employee not found');
  const type = await prisma.payItemType.findFirst({ where: { id: input.typeId, active: true } });
  if (!type) throw new HttpError(400, 'Allowance/deduction type not found');

  const toPeriod = input.recurring ? input.toPeriod ?? null : input.fromPeriod; // one-time = that month only
  return prisma.$transaction(async (tx) => {
    const item = await tx.payItem.create({
      data: { employeeId: input.employeeId, typeId: type.id, amount: input.amount, recurring: input.recurring,
        fromPeriod: input.fromPeriod, toPeriod, reason: input.reason, createdByUserId: user.id },
      include: itemInclude,
    });
    await logAudit({ actorUserId: user.id, action: 'pay_item.create', entity: 'PayItem', entityId: item.id,
      changes: { employeeId: input.employeeId, type: type.code, amount: input.amount, recurring: input.recurring, fromPeriod: input.fromPeriod, toPeriod }, ip }, tx);
    return item;
  });
}

// Changes for one month (fromPeriod..toPeriod covers it) or all of them when no period is given
export async function listItems(q: ListItemsQuery, scope: Prisma.EmployeeWhereInput = {}) {
  const where: Prisma.PayItemWhereInput = { employee: scope };
  if (q.employeeId) where.employeeId = q.employeeId;
  if (q.status) where.status = q.status;
  if (q.period) Object.assign(where, { fromPeriod: { lte: q.period }, OR: [{ recurring: true, toPeriod: null }, { toPeriod: { gte: q.period } }] });
  return prisma.payItem.findMany({ where, include: itemInclude, orderBy: { createdAt: 'desc' } });
}

// Edit a change before HR approves it. Approved changes are fixed: stop or delete them instead.
export async function updateItem(id: number, input: UpdateItemInput, user: AuthUser, ip: Ip) {
  const item = await prisma.payItem.findUnique({ where: { id } });
  if (!item) throw new HttpError(404, 'Item not found');
  if (item.status !== 'pending') throw new HttpError(400, `Only changes waiting for approval can be edited (this one is ${item.status})`);

  const typeId = input.typeId ?? item.typeId;
  if (typeId !== item.typeId) {
    const type = await prisma.payItemType.findFirst({ where: { id: typeId, active: true } });
    if (!type) throw new HttpError(400, 'Allowance/deduction type not found');
  }
  const recurring = input.recurring ?? item.recurring;
  const fromPeriod = input.fromPeriod ?? item.fromPeriod;
  // one-time changes cover only their month; recurring ones may be open-ended (toPeriod null)
  const toPeriod = recurring ? (input.toPeriod === undefined ? item.toPeriod : input.toPeriod) : fromPeriod;
  if (recurring && toPeriod && toPeriod < fromPeriod) throw new HttpError(400, 'The end month is before the start month');

  const data = {
    typeId,
    amount: input.amount ?? item.amount,
    recurring,
    fromPeriod,
    toPeriod,
    reason: input.reason === undefined ? item.reason : input.reason,
  };
  return prisma.$transaction(async (tx) => {
    const updated = await tx.payItem.update({ where: { id }, data, include: itemInclude });
    await logAudit({ actorUserId: user.id, action: 'pay_item.update', entity: 'PayItem', entityId: id, changes: data, ip }, tx);
    return updated;
  });
}

export async function decideItem(id: number, decision: 'approved' | 'rejected', user: AuthUser, ip: Ip) {
  const item = await prisma.payItem.findUnique({ where: { id } });
  if (!item) throw new HttpError(404, 'Item not found');
  if (item.status !== 'pending') throw new HttpError(400, `Item is already ${item.status}`);
  if (item.createdByUserId === user.id) throw new HttpError(403, 'You cannot approve an item you entered');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.payItem.update({
      where: { id }, data: { status: decision, approvedByUserId: user.id, approvedAt: new Date() }, include: itemInclude,
    });
    await logAudit({ actorUserId: user.id, action: `pay_item.${decision === 'approved' ? 'approve' : 'reject'}`, entity: 'PayItem', entityId: id, ip }, tx);
    return updated;
  });
}

// End a recurring item (e.g. loan fully repaid)
export async function stopItem(id: number, toPeriod: string, user: AuthUser, ip: Ip) {
  const item = await prisma.payItem.findUnique({ where: { id } });
  if (!item) throw new HttpError(404, 'Item not found');
  if (!item.recurring) throw new HttpError(400, 'Only recurring items can be stopped');
  if (toPeriod < item.fromPeriod) throw new HttpError(400, 'toPeriod is before the item starts');
  return prisma.$transaction(async (tx) => {
    const updated = await tx.payItem.update({ where: { id }, data: { toPeriod }, include: itemInclude });
    await logAudit({ actorUserId: user.id, action: 'pay_item.stop', entity: 'PayItem', entityId: id,
      changes: { toPeriod: { from: item.toPeriod, to: toPeriod } }, ip }, tx);
    return updated;
  });
}

export async function deleteItem(id: number, user: AuthUser, ip: Ip) {
  const item = await prisma.payItem.findUnique({ where: { id } });
  if (!item) throw new HttpError(404, 'Item not found');
  if (item.status === 'approved') throw new HttpError(400, 'Approved items cannot be deleted - stop them instead');
  await prisma.$transaction(async (tx) => {
    await tx.payItem.delete({ where: { id } });
    await logAudit({ actorUserId: user.id, action: 'pay_item.delete', entity: 'PayItem', entityId: id, ip }, tx);
  });
}
