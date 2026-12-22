import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Removes only the demo data that prisma/demo-seed.ts adds: employees VT-9001 to VT-9030 and their
// leave, VirtuMedia posts, demo logins and demo announcements. Departments, job titles and public
// holidays are kept because real records may use them.
//   CONFIRM_DEMO_CLEANUP=yes npx tsx prisma/demo-cleanup.ts

const prisma = new PrismaClient();

const DEMO_CODES = Array.from({ length: 30 }, (_, i) => `VT-${9001 + i}`);

// Must match the titles in demo-seed.ts
const DEMO_TITLES = [
  'Welcome to the new HR portal',
  'Payslips for November are ready',
  'Technology team lunch on Thursday',
  'Health insurance renewal reminder',
  'Sales targets for Q1 2027',
];

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo cleanup is not for the production database');
  if (process.env.CONFIRM_DEMO_CLEANUP !== 'yes') {
    throw new Error('This deletes the demo data. Run again with CONFIRM_DEMO_CLEANUP=yes to continue.');
  }

  const employees = await prisma.employee.findMany({ where: { employeeCode: { in: DEMO_CODES } }, select: { id: true } });
  const ids = employees.map((e) => e.id);
  if (ids.length === 0) {
    console.log('No demo employees found. Nothing removed.');
    return;
  }

  await prisma.$transaction(async (tx) => {
    const users = await tx.user.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    const userIds = users.map((u) => u.id);

    const requests = await tx.leaveRequest.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    await tx.leaveApproval.deleteMany({ where: { requestId: { in: requests.map((r) => r.id) } } });
    await tx.leaveRequest.deleteMany({ where: { employeeId: { in: ids } } });
    await tx.contract.deleteMany({ where: { employeeId: { in: ids } } });

    await tx.mediaComment.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { post: { employeeId: { in: ids } } }] } });
    await tx.mediaLike.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { post: { employeeId: { in: ids } } }] } });
    await tx.mediaPost.deleteMany({ where: { employeeId: { in: ids } } });

    await tx.announcement.deleteMany({ where: { title: { in: DEMO_TITLES }, createdByUserId: { in: userIds } } });

    await tx.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await tx.user.deleteMany({ where: { id: { in: userIds } } });

    await tx.department.updateMany({ where: { managerId: { in: ids } }, data: { managerId: null } });
    await tx.employee.updateMany({ where: { managerId: { in: ids } }, data: { managerId: null } });
    await tx.employee.deleteMany({ where: { id: { in: ids } } });

    console.log(
      `Removed ${ids.length} demo employees, ${userIds.length} demo logins, ${requests.length} leave requests and their posts and announcements.`,
    );
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
