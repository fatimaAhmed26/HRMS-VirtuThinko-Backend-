// Employees download their own ready-made PDFs: certificates (the HR letter templates) and forms.
// Nothing is saved as a request, and the system does not send anything to HR: the employee emails the PDF.
import { z } from 'zod';
import prisma from '../../config/prisma';
import { HttpError } from '../../utils/httpError';
import { logAudit } from '../../utils/audit';
import { getCompany, getSettings } from '../../utils/settings';
import { letterDate } from '../../utils/letterhead';
import type { AuthUser } from '../../types/express';
import { renderLetterPdf } from './letter.pdf';
import { FORM_TITLES, renderSelfForm, type FormCode } from './self-form.pdf';

export const LETTER_CODES = ['SALARY_CERT', 'EMPLOYMENT_CERT', 'EXPERIENCE_CERT', 'NOC'];
export const FORM_CODES = Object.keys(FORM_TITLES) as FormCode[];

export const selfLetterQuerySchema = z.object({
  addressedTo: z.string().trim().max(150).optional(),
  purpose: z.string().trim().max(255).optional(),
});

const fmtDate = (d: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '-');
const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => values[key] ?? `[${key}]`);

function employeeIdOf(user: AuthUser): number {
  if (!user.employeeId) throw new HttpError(400, 'Your account is not linked to an employee record. Ask HR.');
  return user.employeeId;
}

export async function ownLetter(code: string, user: AuthUser, q: z.infer<typeof selfLetterQuerySchema>, ip: string | null) {
  if (!LETTER_CODES.includes(code)) throw new HttpError(404, 'Unknown certificate');
  const employeeId = employeeIdOf(user);
  const type = await prisma.requestType.findFirst({ where: { code, active: true } });
  if (!type?.template) throw new HttpError(400, 'This certificate is not set up yet. Ask HR.');

  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { department: { select: { name: true } } } });
  const contract = await prisma.contract.findFirst({ where: { employeeId, status: 'active' }, orderBy: { startDate: 'desc' } });
  const usesSalary = /\{\{\s*(basicSalary|housingAllowance|transportAllowance|totalSalary)\s*\}\}/.test(type.template);
  if (usesSalary && !contract) throw new HttpError(400, 'Your salary details are not set up yet. Ask HR.');

  const company = await getCompany();
  const settings = await getSettings();
  const decimals = emp.country === 'SA' ? 2 : 3;
  const money = (v: { toNumber(): number } | undefined) => (v ? v.toNumber().toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '-');
  const total = contract ? contract.basicSalary.plus(contract.housingAllowance).plus(contract.transportAllowance) : undefined;

  const values: Record<string, string> = {
    employeeName: `${emp.firstName} ${emp.lastName}`,
    employeeCode: emp.employeeCode,
    jobTitle: contract?.jobTitle ?? emp.jobTitle ?? '-',
    department: emp.department?.name ?? '-',
    nationality: emp.nationality ?? '-',
    cprNumber: emp.cprNumber ?? '-',
    hireDate: fmtDate(emp.hireDate),
    basicSalary: money(contract?.basicSalary),
    housingAllowance: money(contract?.housingAllowance),
    transportAllowance: money(contract?.transportAllowance),
    totalSalary: money(total),
    currency: contract?.currency ?? (emp.country === 'SA' ? 'SAR' : 'BHD'),
    bankName: emp.bankName ?? '-',
    addressedTo: q.addressedTo || 'To Whom It May Concern',
    purpose: q.purpose ?? '',
    details: '',
    companyName: company.name,
    today: fmtDate(new Date()),
  };

  const pdf = await renderLetterPdf({
    company, title: type.name, reference: emp.employeeCode, date: letterDate(new Date()), addressedTo: values.addressedTo,
    body: fill(type.template, values), signatoryName: settings.hrSignatoryName, signatoryTitle: settings.hrSignatoryTitle,
  });
  await logAudit({ actorUserId: user.id, action: 'self_document.download', entity: 'Employee', entityId: emp.id, changes: { document: code }, ip });
  return { pdf, fileName: `${code.toLowerCase()}-${emp.employeeCode}.pdf` };
}

export async function ownForm(code: string, user: AuthUser, ip: string | null) {
  if (!FORM_CODES.includes(code as FormCode)) throw new HttpError(404, 'Unknown form');
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeIdOf(user) }, include: { department: { select: { name: true } } } });
  const pdf = await renderSelfForm(code as FormCode, {
    employeeName: `${emp.firstName} ${emp.lastName}`,
    employeeCode: emp.employeeCode,
    department: emp.department?.name ?? '',
    jobTitle: emp.jobTitle ?? '',
    nationality: emp.nationality ?? '',
    cprNumber: emp.cprNumber ?? '',
    bankName: emp.bankName ?? '',
  }, letterDate(new Date()));
  await logAudit({ actorUserId: user.id, action: 'self_document.download', entity: 'Employee', entityId: emp.id, changes: { document: code }, ip });
  return { pdf, fileName: `${code.toLowerCase()}-${emp.employeeCode}.pdf` };
}
