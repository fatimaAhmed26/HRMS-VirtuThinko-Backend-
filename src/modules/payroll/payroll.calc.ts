// Builds one employee's payslip for a period (BR-4.4 .. BR-4.11)
import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma';
import { countDays, monthsOfService, toDateKey, type Tier } from '../leave/leave.rules';
import { contributionBase, D, dailyRate, itemCode, periodRange, prorationFactor, round, socialInsurance } from './payroll.rules';
import type { ContractTerms } from '../contracts/contract.schema';
import { getGosiEmployeeRate } from './payroll.gosi';

export interface LineItem {
  code: string;
  name: string;
  amount: string;
  source: 'contract' | 'manual' | 'automatic' | 'statutory';
  note?: string;
  rate?: number;
}

// When an employee is left out of a run, `tag` says why (shown on the run as "Not in this run")
export type CalcResult =
  | { ok: true; payslip: Omit<Prisma.PayslipUncheckedCreateInput, 'runId'>; warnings: string[] }
  | { ok: false; reason: string; tag: string };

const sum = (items: LineItem[]) => items.reduce((s, i) => s.plus(i.amount), D(0));

// Why there is no contract covering the period: a contract still waiting for signature, one that has ended, or none
async function noContractTag(employeeId: number, start: Date): Promise<string> {
  const awaitingSignature = await prisma.contract.findFirst({
    where: { employeeId, signatureRequest: { is: { status: 'sent' } } },
    select: { id: true },
  });
  if (awaitingSignature) return 'Draft contract';
  const ended = await prisma.contract.findFirst({
    where: { employeeId, OR: [{ endDate: { lt: start } }, { status: { in: ['expired', 'terminated'] } }] },
    select: { id: true },
  });
  return ended ? 'Ended' : 'No contract';
}

export async function calculatePayslip(employeeId: number, period: string): Promise<CalcResult> {
  const { start, end } = periodRange(period);
  const warnings: string[] = [];

  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true, employeeCode: true, firstName: true, lastName: true, jobTitle: true, country: true,
      isNational: true, siNewScheme: true, hireDate: true, employmentType: true, department: { select: { name: true } },
    },
  });
  if (!emp) return { ok: false, reason: 'Employee not found', tag: 'Not found' };
  if (emp.employmentType === 'Intern') return { ok: false, reason: 'Interns are unpaid and are not part of payroll', tag: 'Intern' };

  // salary comes from the single active contract (BR-4.10)
  const contract = await prisma.contract.findFirst({
    where: { employeeId, status: 'active', startDate: { lte: end }, OR: [{ endDate: null }, { endDate: { gte: start } }] },
    orderBy: { startDate: 'desc' },
  });
  if (!contract) {
    return { ok: false, reason: 'No active contract covering this period', tag: await noContractTag(employeeId, start) };
  }

  const factor = prorationFactor(emp.hireDate, period);
  if (factor.isZero()) return { ok: false, reason: 'Hire date is after this period', tag: 'Starts later' };
  if (factor.lessThan(1)) warnings.push(`Joined during the period - paid ${factor.times(30).toFixed(0)}/30 days`);

  const c = emp.country;
  const money = (v: Prisma.Decimal) => round(v, c).toFixed();
  // interns get a flat monthly stipend (the contract's basic amount): no allowances, no social insurance
  const isIntern = emp.employmentType === 'Intern';

  // earnings from the contract
  const basic = round(contract.basicSalary.times(factor), c);
  const earnings: LineItem[] = [isIntern
    ? { code: 'STIPEND', name: 'Monthly stipend', amount: basic.toFixed(), source: 'contract' }
    : { code: 'BASIC', name: 'Basic salary', amount: basic.toFixed(), source: 'contract' }];
  if (!isIntern && !contract.housingAllowance.isZero()) {
    earnings.push({ code: 'HOUSING', name: 'Housing allowance', amount: money(contract.housingAllowance.times(factor)), source: 'contract' });
  }
  if (!isIntern && !contract.transportAllowance.isZero()) {
    earnings.push({ code: 'TRANSPORT', name: 'Transportation allowance', amount: money(contract.transportAllowance.times(factor)), source: 'contract' });
  }

  // approved recurring / one-time items for this period
  const items = await prisma.payItem.findMany({
    where: {
      employeeId, status: 'approved', fromPeriod: { lte: period },
      OR: [{ recurring: true, toPeriod: null }, { toPeriod: { gte: period } }],
    },
    include: { type: true },
    orderBy: { id: 'asc' },
  });
  const deductions: LineItem[] = [];
  // monthly allowances and deductions from the contract's salary package (phone allowance, loan repayment, ...)
  // yearly bonuses are paid on approval, so they are not part of the monthly payslip
  if (!isIntern) {
    const terms = (contract.terms ?? {}) as unknown as Partial<ContractTerms>;
    for (const it of terms.items ?? []) {
      if (it.paid !== 'monthly') continue;
      const code = itemCode(it.label);
      if (it.kind === 'allowance') {
        earnings.push({ code, name: it.label, amount: money(D(it.amount).times(factor)), source: 'contract' });
      } else if (it.kind === 'deduction') {
        deductions.push({ code, name: it.label, amount: money(D(it.amount)), source: 'contract' });
      }
    }
  }
  let contributoryExtra = D(0);
  for (const it of items) {
    const line: LineItem = { code: it.type.code, name: it.type.name, amount: money(it.amount), source: 'manual', note: it.reason ?? undefined };
    if (it.type.kind === 'earning') {
      earnings.push(line);
      if (it.type.contributory) contributoryExtra = contributoryExtra.plus(it.amount);
    } else {
      deductions.push(line);
    }
  }

  // leave: automatic deduction only for unpaid leave (BR-4.5); partly-paid leave is flagged for HR (BR-4.3)
  const leaves = await prisma.leaveRequest.findMany({
    where: { employeeId, status: 'approved', startDate: { lte: end }, endDate: { gte: start } },
    include: { leaveType: true },
  });
  if (leaves.length > 0) {
    const holidays = new Set(
      (await prisma.publicHoliday.findMany({ where: { country: c, date: { gte: start, lte: end } } })).map((h) => toDateKey(h.date))
    );
    for (const l of leaves) {
      const from = l.startDate > start ? l.startDate : start;
      const to = l.endDate < end ? l.endDate : end;
      const daysThisMonth = countDays(from, to, l.leaveType.countWorkingDays, holidays);
      if (l.leaveType.code === 'UNPAID') {
        deductions.push({
          code: 'UNPAID_LEAVE', name: 'Unpaid leave', source: 'automatic',
          amount: money(dailyRate(contract.basicSalary).times(daysThisMonth)),
          note: `${daysThisMonth} day(s) x basic/30 (leave #${l.id})`,
        });
      } else {
        const tiers = (Array.isArray(l.payBreakdown) ? l.payBreakdown : []) as unknown as Tier[];
        if (tiers.some((t) => t.payPercent < 100)) {
          warnings.push(`${l.leaveType.name} #${l.id} has partly-paid or unpaid days - review and add a manual deduction (BR-4.3)`);
        }
      }
    }
  }

  // social insurance on basic + housing + contributory allowances, capped (not for intern stipends)
  const employerContributions: LineItem[] = [];
  if (!isIntern) {
    const housing = earnings.find((e) => e.code === 'HOUSING')?.amount ?? '0';
    const base = contributionBase(c, basic.plus(housing).plus(contributoryExtra));
    const years = emp.hireDate ? monthsOfService(emp.hireDate, end) / 12 : 0;
    const si = socialInsurance({ country: c, isNational: emp.isNational, siNewScheme: emp.siNewScheme, yearsOfService: years }, period);
    // Saudi nationals: GOSI employee deductions need the employee share set in Payroll settings
    let employeeLines = si.employee;
    if (c === 'SA' && emp.isNational) {
      const gosiRate = await getGosiEmployeeRate();
      if (gosiRate === null) {
        employeeLines = [];
        warnings.push('GOSI employee share is not set in Payroll settings - GOSI not deducted');
      } else {
        employeeLines = si.employee.map((r) => (r.code === 'GOSI_ANNUITY' ? { ...r, rate: gosiRate } : r));
      }
    }
    for (const r of employeeLines) {
      deductions.push({ code: r.code, name: r.name, amount: money(base.times(r.rate).div(100)), source: 'statutory', rate: r.rate });
    }
    for (const r of si.employer) {
      employerContributions.push({ code: r.code, name: r.name, amount: money(base.times(r.rate).div(100)), source: 'statutory', rate: r.rate });
    }
  }

  // totals (BR-4.6, BR-4.7)
  const gross = sum(earnings);
  const totalDeductions = sum(deductions);
  const net = gross.minus(totalDeductions);
  if (net.isNegative()) warnings.push('Deductions exceed gross salary - net pay is negative');

  return {
    ok: true,
    warnings,
    payslip: {
      employeeId: emp.id,
      contractId: contract.id,
      employeeCode: emp.employeeCode,
      employeeName: `${emp.firstName} ${emp.lastName}`,
      department: emp.department?.name ?? null,
      jobTitle: emp.jobTitle,
      country: c,
      currency: contract.currency,
      basicSalary: basic,
      earnings: earnings as unknown as Prisma.InputJsonValue,
      deductions: deductions as unknown as Prisma.InputJsonValue,
      employerContributions: employerContributions as unknown as Prisma.InputJsonValue,
      grossSalary: round(gross, c),
      totalDeductions: round(totalDeductions, c),
      netSalary: round(net, c),
    },
  };
}
