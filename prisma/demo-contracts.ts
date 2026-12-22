import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Adds an active unlimited contract to each demo employee (VT-9001 to VT-9030) who doesn't have one.
// Run after prisma/demo-seed.ts:  npx tsx prisma/demo-contracts.ts

const prisma = new PrismaClient();

const DEMO_CODES = Array.from({ length: 30 }, (_, i) => `VT-${9001 + i}`);
const COMPANY = 'VirtuThinko W.L.L.';

// [basic salary, housing, transport] in BHD, by job title
const PAY: Record<string, [number, number, number]> = {
  'HR Manager': [1800, 200, 60],
  'Finance Manager': [1800, 200, 60],
  'Technology Manager': [2000, 200, 60],
  'Operations Manager': [1700, 180, 60],
  'Sales Manager': [1700, 180, 60],
  'HR Officer': [750, 120, 40],
  'Recruitment Officer': [700, 120, 40],
  Accountant: [800, 120, 40],
  'Payroll Officer': [850, 120, 40],
  'Financial Analyst': [900, 120, 40],
  'Software Engineer': [1100, 150, 50],
  'QA Engineer': [850, 130, 50],
  'IT Support Specialist': [650, 110, 40],
  'Network Engineer': [1000, 150, 50],
  'Operations Coordinator': [700, 120, 40],
  'Warehouse Supervisor': [750, 120, 40],
  'Customer Service Agent': [500, 100, 30],
  'Warehouse Operator': [450, 90, 30],
  'Delivery Driver': [450, 90, 30],
  'Sales Executive': [650, 120, 40],
  'Account Manager': [800, 130, 40],
};

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data is not for the production database');

  const hr = await prisma.user.findUnique({ where: { username: 'hr.admin' } });
  if (!hr) throw new Error('The hr.admin login is missing. Run prisma/demo-seed.ts first.');

  const employees = await prisma.employee.findMany({
    where: { employeeCode: { in: DEMO_CODES } },
    select: { id: true, jobTitle: true, hireDate: true },
    orderBy: { employeeCode: 'asc' },
  });
  if (employees.length === 0) throw new Error('No demo employees found. Run prisma/demo-seed.ts first.');

  const withContract = new Set(
    (await prisma.contract.findMany({ where: { employeeId: { in: employees.map((e) => e.id) } }, select: { employeeId: true } }))
      .map((c) => c.employeeId),
  );

  const year = new Date().getUTCFullYear();
  const prefix = `CT-${year}-`;
  const last = await prisma.contract.findFirst({
    where: { contractNumber: { startsWith: prefix } }, orderBy: { id: 'desc' }, select: { contractNumber: true },
  });
  let n = last?.contractNumber ? parseInt(last.contractNumber.slice(prefix.length), 10) || 0 : 0;

  let added = 0;
  for (const e of employees) {
    if (withContract.has(e.id)) continue;
    const [basic, housing, transport] = PAY[e.jobTitle ?? ''] ?? [600, 100, 30];
    n += 1;
    await prisma.contract.create({
      data: {
        employeeId: e.id,
        contractNumber: `${prefix}${String(n).padStart(4, '0')}`,
        contractType: 'unlimited',
        title: 'Unlimited Employment Contract',
        jobTitle: e.jobTitle,
        startDate: e.hireDate ?? new Date(),
        endDate: null,
        basicSalary: basic,
        housingAllowance: housing,
        transportAllowance: transport,
        weeklyHours: 48,
        currency: 'BHD',
        status: 'active',
        terms: { employingEntity: COMPANY, probationMonths: 3, noticeDays: 30, annualLeaveDays: 30, items: [] },
        createdByUserId: hr.id,
      },
    });
    added += 1;
  }

  console.log(added === 0 ? 'Every demo employee already has a contract. Nothing added.' : `Added ${added} demo contracts.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
