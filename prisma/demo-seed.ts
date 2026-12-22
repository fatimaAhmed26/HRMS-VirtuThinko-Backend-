import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

// Demo data for presentations. Run after prisma/seed.ts:
//   npx tsx prisma/demo-seed.ts
// .env needs:
//   DEMO_HR_EMAIL, DEMO_EMPLOYEE_EMAIL   the email addresses to log in with
//   DEMO_PASSWORD                        the password for both accounts
// Does nothing if the demo data is already there.

const prisma = new PrismaClient();

const DEPARTMENTS: Record<string, string> = {
  'Human Resources': 'Manama HQ',
  Finance: 'Manama HQ',
  Technology: 'Manama HQ',
  Sales: 'Manama HQ',
  Operations: 'Muharraq Warehouse',
};

type Person = {
  no: number;
  first: string;
  last: string;
  dept: string;
  title: string;
  gender: 'Male' | 'Female';
  hired: string;
  manager?: number;
  email?: string;
};

const PEOPLE: Person[] = [
  // managers (no manager above them)
  { no: 9001, first: 'Fatima', last: 'Abdulla', dept: 'Human Resources', title: 'HR Manager', gender: 'Female', hired: '2017-02-12', email: 'DEMO_HR' },
  { no: 9002, first: 'Yousef', last: 'Al Mahmood', dept: 'Finance', title: 'Finance Manager', gender: 'Male', hired: '2016-09-15' },
  { no: 9003, first: 'Mariam', last: 'Hamdan', dept: 'Technology', title: 'Technology Manager', gender: 'Female', hired: '2018-01-07' },
  { no: 9004, first: 'Omar', last: 'Saleh', dept: 'Operations', title: 'Operations Manager', gender: 'Male', hired: '2015-05-22' },
  { no: 9005, first: 'Maryam', last: 'Jaffar', dept: 'Sales', title: 'Sales Manager', gender: 'Female', hired: '2019-02-10' },
  // Human Resources
  { no: 9006, first: 'Noor', last: 'Al Qassab', dept: 'Human Resources', title: 'HR Officer', gender: 'Female', hired: '2021-06-01', manager: 9001 },
  { no: 9007, first: 'Ghada', last: 'Sultan', dept: 'Human Resources', title: 'Recruitment Officer', gender: 'Female', hired: '2022-10-03', manager: 9001 },
  // Finance
  { no: 9008, first: 'Sara', last: 'Fakhro', dept: 'Finance', title: 'Accountant', gender: 'Female', hired: '2020-08-17', manager: 9002 },
  { no: 9009, first: 'Ahmed', last: 'Rashid', dept: 'Finance', title: 'Payroll Officer', gender: 'Male', hired: '2020-08-03', manager: 9002 },
  { no: 9010, first: 'Hassan', last: 'Jaber', dept: 'Finance', title: 'Financial Analyst', gender: 'Male', hired: '2022-04-11', manager: 9002 },
  { no: 9011, first: 'Rania', last: 'Qasim', dept: 'Finance', title: 'Accountant', gender: 'Female', hired: '2023-01-16', manager: 9002 },
  // Technology
  { no: 9012, first: 'Khalid', last: 'Ebrahim', dept: 'Technology', title: 'Software Engineer', gender: 'Male', hired: '2021-10-04', manager: 9003 },
  { no: 9013, first: 'Hala', last: 'Mansoor', dept: 'Technology', title: 'QA Engineer', gender: 'Female', hired: '2022-03-21', manager: 9003 },
  { no: 9014, first: 'Faisal', last: 'Darwish', dept: 'Technology', title: 'IT Support Specialist', gender: 'Male', hired: '2023-07-11', manager: 9003 },
  { no: 9015, first: 'Aisha', last: 'Al Sayed', dept: 'Technology', title: 'Software Engineer', gender: 'Female', hired: '2023-02-20', manager: 9003 },
  { no: 9016, first: 'Mohammed', last: 'Janahi', dept: 'Technology', title: 'Software Engineer', gender: 'Male', hired: '2024-05-06', manager: 9003 },
  { no: 9017, first: 'Zahra', last: 'Ebrahim', dept: 'Technology', title: 'QA Engineer', gender: 'Female', hired: '2024-11-18', manager: 9003 },
  { no: 9018, first: 'Yusuf', last: 'Mahfoodh', dept: 'Technology', title: 'Network Engineer', gender: 'Male', hired: '2019-06-02', manager: 9003 },
  // Operations
  { no: 9019, first: 'Dana', last: 'Al Zayani', dept: 'Operations', title: 'Operations Coordinator', gender: 'Female', hired: '2019-11-18', manager: 9004 },
  { no: 9020, first: 'Jassim', last: 'Matar', dept: 'Operations', title: 'Warehouse Supervisor', gender: 'Male', hired: '2018-04-09', manager: 9004 },
  { no: 9021, first: 'Reem', last: 'Buhamad', dept: 'Operations', title: 'Customer Service Agent', gender: 'Female', hired: '2024-02-05', manager: 9004 },
  { no: 9022, first: 'Salman', last: 'Ahmed', dept: 'Operations', title: 'Warehouse Operator', gender: 'Male', hired: '2021-09-12', manager: 9004 },
  { no: 9023, first: 'Latifa', last: 'Hashim', dept: 'Operations', title: 'Customer Service Agent', gender: 'Female', hired: '2023-08-28', manager: 9004 },
  { no: 9024, first: 'Ebrahim', last: 'Yousif', dept: 'Operations', title: 'Delivery Driver', gender: 'Male', hired: '2022-12-01', manager: 9004 },
  // Sales
  { no: 9025, first: 'Hussain', last: 'Ali', dept: 'Sales', title: 'Sales Executive', gender: 'Male', hired: '2023-05-14', manager: 9005 },
  { no: 9026, first: 'Zainab', last: 'Kadhem', dept: 'Sales', title: 'Sales Executive', gender: 'Female', hired: '2024-09-02', manager: 9005 },
  { no: 9027, first: 'Abdulla', last: 'Nasser', dept: 'Sales', title: 'Sales Executive', gender: 'Male', hired: '2022-07-25', manager: 9005 },
  { no: 9028, first: 'Shaikha', last: 'Mirza', dept: 'Sales', title: 'Account Manager', gender: 'Female', hired: '2021-03-08', manager: 9005 },
  { no: 9029, first: 'Ali', last: 'Mohammed Hasan', dept: 'Sales', title: 'Sales Executive', gender: 'Male', hired: '2025-01-13', manager: 9005 },
  { no: 9030, first: 'Ahmed', last: 'Jassim', dept: 'Operations', title: 'Warehouse Operator', gender: 'Male', hired: '2025-03-03', manager: 9004 },
];

// Every demo employee gets a login with the same email as their employee record. Edit the emails in the users table later.
// The HR Manager gets HR Admin, other managers get Manager, everyone else gets Employee.
const roleFor = (p: Person) => (p.no === 9001 ? 'HR Admin' : p.manager ? 'Employee' : 'Manager');
const usernameFor = (p: Person, email: string) => (p.no === 9001 ? 'hr.admin' : p.no === 9012 ? 'employee.demo' : email);

// [employee no, leave code, start, end, days, status, reason]
const LEAVE: [number, string, string, string, number, string, string | null][] = [
  [9012, 'ANNUAL', '2026-12-21', '2026-12-23', 3, 'pending_manager', 'Family trip'],
  [9019, 'ANNUAL', '2026-12-28', '2027-01-01', 5, 'pending_manager', null],
  [9009, 'ANNUAL', '2027-01-18', '2027-01-22', 5, 'pending_manager', 'Vacation with family'],
  [9026, 'MARRIAGE', '2027-02-14', '2027-02-16', 3, 'pending_manager', null],
  [9013, 'UNPAID', '2027-01-10', '2027-01-11', 2, 'pending_hr', 'Personal matters'],
  [9025, 'ANNUAL', '2026-12-14', '2026-12-15', 2, 'approved', null],
  [9008, 'ANNUAL', '2026-11-24', '2026-11-26', 3, 'approved', 'Short break'],
  [9021, 'BEREAVEMENT', '2026-12-03', '2026-12-05', 3, 'approved', 'Family bereavement'],
  [9020, 'ANNUAL', '2026-12-22', '2026-12-22', 1, 'rejected', 'Team coverage needed that day'],
  [9014, 'ANNUAL', '2026-12-07', '2026-12-08', 2, 'cancelled', null],
  [9016, 'ANNUAL', '2027-01-04', '2027-01-08', 5, 'pending_manager', null],
  [9028, 'ANNUAL', '2026-12-18', '2026-12-20', 3, 'approved', 'Visiting family abroad'],
];

const ANNOUNCEMENTS = [
  {
    title: 'Welcome to the new HR portal',
    body: 'Leave requests, payslips and your employee record are now in one place. Questions go to the HR team.',
    priority: 'normal',
    pinned: true,
    audience: 'all',
    publishAt: '2026-12-01',
  },
  {
    title: 'Payslips for November are ready',
    body: 'Payslips for November are available in the payroll section. Contact Payroll if anything looks wrong.',
    priority: 'normal',
    pinned: false,
    audience: 'all',
    publishAt: '2026-12-10',
  },
  {
    title: 'Technology team lunch on Thursday',
    body: 'Lunch for the Technology team at 1:00 PM in the Manama office. Please confirm with Mariam Hamdan.',
    priority: 'normal',
    pinned: false,
    audience: 'departments',
    departments: ['Technology'],
    publishAt: '2026-12-11',
  },
  {
    title: 'Health insurance renewal reminder',
    body: 'Please update your dependants’ details before 31 December. Changes after this date apply from January.',
    priority: 'important',
    pinned: false,
    audience: 'all',
    publishAt: '2026-12-09',
    expiresAt: '2026-12-31',
  },
  {
    title: 'Sales targets for Q1 2027',
    body: 'Sales targets for next quarter are shared with the sales team. Maryam will go through them at Monday’s meeting.',
    priority: 'normal',
    pinned: false,
    audience: 'employees',
    employees: [9025, 9026],
    publishAt: '2026-12-08',
  },
];

const HOLIDAYS = [
  { date: '2026-12-16', name: 'National Day' },
  { date: '2026-12-17', name: 'National Day' },
  { date: '2027-01-01', name: "New Year's Day" },
];

const POSTS: { author: number; kind: 'text' | 'quote'; body: string; likes: number[]; comments: [number, string][] }[] = [
  {
    author: 9003,
    kind: 'text',
    body: 'The new release went out this morning. Thank you to everyone who helped test it.',
    likes: [9012, 9013, 9014, 9001],
    comments: [[9013, 'Great work, team!']],
  },
  {
    author: 9019,
    kind: 'text',
    body: 'The shipment from the supplier arrived early today and everything was checked in on time.',
    likes: [9020, 9021, 9004],
    comments: [[9020, 'Thanks Dana for organising the team']],
  },
  {
    author: 9001,
    kind: 'quote',
    body: 'Good work is a team sport.',
    likes: [9006, 9002, 9005, 9008],
    comments: [],
  },
  {
    author: 9013,
    kind: 'text',
    body: 'Found a tricky rounding bug in the payroll calculation. It is fixed now and covered by tests.',
    likes: [9012, 9009],
    comments: [[9009, 'Nice catch, thank you!']],
  },
  {
    author: 9026,
    kind: 'text',
    body: 'Congratulations to Hussain on closing the biggest deal this quarter!',
    likes: [9025, 9005, 9021],
    comments: [[9005, 'Well deserved']],
  },
];

const code = (no: number) => `VT-${no}`;
const generatedEmail = (p: Person) => `${p.first}.${p.last}`.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '') + '@example.com';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data is not for the production database');
  const password = process.env.DEMO_PASSWORD;
  const hrEmail = process.env.DEMO_HR_EMAIL;
  const employeeEmail = process.env.DEMO_EMPLOYEE_EMAIL;
  if (!password) throw new Error('Set DEMO_PASSWORD in .env (used for the demo logins)');
  if (!hrEmail || !employeeEmail) throw new Error('Set DEMO_HR_EMAIL and DEMO_EMPLOYEE_EMAIL in .env');

  if (await prisma.employee.findUnique({ where: { employeeCode: code(9001) } })) {
    console.log('Demo data is already in this database. Nothing added.');
    return;
  }

  const emailOf = (p: Person) => (p.email === 'DEMO_HR' ? hrEmail : p.no === 9012 ? employeeEmail : generatedEmail(p));

  const deptId = new Map<string, number>();
  for (const [name, location] of Object.entries(DEPARTMENTS)) {
    const d = await prisma.department.upsert({ where: { name }, update: {}, create: { name, location } });
    deptId.set(name, d.id);
  }

  const titles = new Set(PEOPLE.map((p) => `${p.dept}|${p.title}`));
  for (const key of titles) {
    const [dept, name] = key.split('|');
    const departmentId = deptId.get(dept)!;
    await prisma.jobTitle.upsert({
      where: { departmentId_name_country: { departmentId, name, country: 'BH' } },
      update: {},
      create: { departmentId, name, country: 'BH' },
    });
  }

  const empId = new Map<number, number>();
  for (const p of PEOPLE) {
    const emp = await prisma.employee.create({
      data: {
        employeeCode: code(p.no),
        firstName: p.first,
        lastName: p.last,
        email: emailOf(p),
        phone: `+973 3900 ${p.no}`,
        gender: p.gender,
        birthDate: new Date(`${1980 + (p.no % 16)}-06-15`),
        nationality: 'Bahraini',
        isNational: true,
        country: 'BH',
        status: 'active',
        employmentType: 'Full-time',
        workLocation: DEPARTMENTS[p.dept],
        hireDate: new Date(p.hired),
        departmentId: deptId.get(p.dept),
        jobTitle: p.title,
      },
    });
    empId.set(p.no, emp.id);
  }

  for (const p of PEOPLE) {
    if (p.manager) await prisma.employee.update({ where: { id: empId.get(p.no)! }, data: { managerId: empId.get(p.manager)! } });
    else await prisma.department.update({ where: { id: deptId.get(p.dept)! }, data: { managerId: empId.get(p.no)! } });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const userId = new Map<string, number>();
  for (const p of PEOPLE) {
    const email = emailOf(p);
    const username = usernameFor(p, email);
    const user = await prisma.user.create({
      data: { username, email, passwordHash, employeeId: empId.get(p.no)! },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleFor(p) } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    userId.set(username, user.id);
  }

  for (const [no, type, start, end, days, status, reason] of LEAVE) {
    const leaveType = await prisma.leaveType.findUniqueOrThrow({ where: { country_code: { country: 'BH', code: type } } });
    await prisma.leaveRequest.create({
      data: {
        employeeId: empId.get(no)!,
        leaveTypeId: leaveType.id,
        startDate: new Date(start),
        endDate: new Date(end),
        days,
        status,
        reason,
      },
    });
  }

  const hrUser = userId.get('hr.admin')!;
  for (const a of ANNOUNCEMENTS) {
    await prisma.announcement.create({
      data: {
        title: a.title,
        body: a.body,
        priority: a.priority,
        pinned: a.pinned,
        audience: a.audience,
        departmentIds: a.departments ? a.departments.map((d) => deptId.get(d)!) : undefined,
        employeeIds: a.employees ? a.employees.map((n) => empId.get(n)!) : undefined,
        publishAt: new Date(a.publishAt),
        expiresAt: a.expiresAt ? new Date(a.expiresAt) : null,
        notified: true,
        createdByUserId: hrUser,
      },
    });
  }

  for (const h of HOLIDAYS) {
    await prisma.publicHoliday.upsert({
      where: { country_date: { country: 'BH', date: new Date(h.date) } },
      update: { name: h.name },
      create: { country: 'BH', date: new Date(h.date), name: h.name },
    });
  }

  for (const post of POSTS) {
    const created = await prisma.mediaPost.create({
      data: { employeeId: empId.get(post.author)!, kind: post.kind, body: post.body },
    });
    for (const no of post.likes) await prisma.mediaLike.create({ data: { postId: created.id, employeeId: empId.get(no)! } });
    for (const [no, body] of post.comments) await prisma.mediaComment.create({ data: { postId: created.id, employeeId: empId.get(no)!, body } });
  }

  console.log(
    `Added demo data: ${PEOPLE.length} employees, ${Object.keys(DEPARTMENTS).length} departments, ${LEAVE.length} leave requests, ` +
      `${ANNOUNCEMENTS.length} announcements, ${HOLIDAYS.length} public holidays, ${POSTS.length} VirtuMedia posts.`,
  );
  console.log(`HR login: ${hrEmail}   Employee login: ${employeeEmail}   Password: the one in DEMO_PASSWORD`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
