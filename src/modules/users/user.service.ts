import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma';
import { HttpError } from '../../utils/httpError';
import { diff, logAudit } from '../../utils/audit';
import { hashPassword, verifyPassword } from '../../utils/password';
import { newPasswordSetup } from '../../utils/passwordSetup';
import { sendMail } from '../../utils/mailer';
import { CLIENT_URL } from '../../config/env';
import { revokeSessions } from '../auth/auth.service';
import { ENTITY_SCOPES } from '../../utils/scope';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from './user.schema';

export interface Actor {
  userId: number;
  ip: string | null;
  permissions?: string[];
}

const SUPER_ADMIN = 'Super Admin';

function setupText(username: string, link: string) {
  return [
    'Your VirtuThinko HR portal account is ready.',
    '',
    'Choose your password with this link. It works once and expires in 48 hours:',
    link,
    '',
    `Username: ${username}`,
    '',
    'If you did not expect this email, tell HR.',
  ].join('\n');
}

// Never select passwordHash in anything we send back
const userSelect = {
  id: true,
  username: true,
  email: true,
  status: true,
  entityScope: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, status: true } },
  roles: { select: { role: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function present(user: UserRow) {
  return { ...user, roles: user.roles.map((r) => r.role) };
}

async function findOrThrow(id: number) {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw new HttpError(404, 'User not found');
  return user;
}

// A role can only be given by someone who already has every permission in it
async function checkRoles(roleIds: number[], actor: Actor) {
  const unique = [...new Set(roleIds)];
  const found = await prisma.role.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true, permissions: { select: { permission: { select: { name: true } } } } },
  });
  if (found.length !== unique.length) throw new HttpError(400, 'One or more roles do not exist');
  const held = actor.permissions ?? [];
  const tooHigh = found.filter((r) => r.permissions.some((p) => !held.includes(p.permission.name)));
  if (tooHigh.length) throw new HttpError(403, `You cannot assign a role with more access than you have: ${tooHigh.map((r) => r.name).join(', ')}`);
  return found.map((r) => ({ id: r.id, name: r.name }));
}

// An employee can only have one login, and must be active
async function checkEmployee(employeeId: number, exceptUserId?: number) {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, email: true, status: true, employmentType: true, user: { select: { id: true } } },
  });
  if (!emp) throw new HttpError(400, 'Employee not found');
  if (emp.employmentType === 'Intern') throw new HttpError(400, 'Interns do not get a portal account');
  if (emp.status !== 'active') throw new HttpError(400, 'Cannot link an account to an inactive employee');
  if (emp.user && emp.user.id !== exceptUserId) throw new HttpError(409, 'This employee already has a user account');
  return emp;
}

// Nobody can edit, reset, deactivate or re-role an account that has access they don't have themselves
async function assertCanManage(targetId: number, actor: Actor) {
  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { roles: { select: { role: { select: { permissions: { select: { permission: { select: { name: true } } } } } } } } },
  });
  if (!target) throw new HttpError(404, 'User not found');
  const held = actor.permissions ?? [];
  const higher = target.roles.some((r) => r.role.permissions.some((p) => !held.includes(p.permission.name)));
  if (higher) throw new HttpError(403, 'You cannot manage an account that has more access than you');
}

// A user limited to one entity (BH or SA) can only give that same entity
async function checkScope(scope: (typeof ENTITY_SCOPES)[number], actor: Actor) {
  const me = await prisma.user.findUnique({ where: { id: actor.userId }, select: { entityScope: true } });
  const mine = me?.entityScope ?? 'ALL';
  if (mine !== 'ALL' && scope !== mine) throw new HttpError(403, `Your access is limited to ${mine}, so you can only give ${mine} access`);
}

// Prevent locking everyone out: there must always be one active Super Admin
async function assertNotLastSuperAdmin(userId: number) {
  const isSuper = await prisma.userRole.findFirst({ where: { userId, role: { name: SUPER_ADMIN } } });
  if (!isSuper) return;
  const activeSupers = await prisma.user.count({
    where: { status: 'active', roles: { some: { role: { name: SUPER_ADMIN } } } },
  });
  if (activeSupers <= 1) throw new HttpError(400, 'Cannot remove or deactivate the last active Super Admin');
}

export async function list(q: ListUsersQuery) {
  const where: Prisma.UserWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.roleId) where.roles = { some: { roleId: q.roleId } };
  if (q.search) {
    where.OR = [
      { username: { contains: q.search } },
      { email: { contains: q.search } },
      { employee: { firstName: { contains: q.search } } },
      { employee: { lastName: { contains: q.search } } },
      { employee: { employeeCode: { contains: q.search } } },
    ];
  }

  const [total, rows] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: { id: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);

  return { items: rows.map(present), page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) };
}

export async function getById(id: number) {
  return present(await findOrThrow(id));
}

export async function create(input: CreateUserInput, actor: Actor) {
  const roles = await checkRoles(input.roleIds, actor);
  const employee = input.employeeId ? await checkEmployee(input.employeeId) : null;

  const email = input.email ?? employee?.email;
  if (!email) throw new HttpError(400, 'Email is required when no employee is linked');

  const me = await prisma.user.findUnique({ where: { id: actor.userId }, select: { entityScope: true } });
  const entityScope = input.entityScope ?? me?.entityScope ?? 'ALL';
  await checkScope(entityScope as (typeof ENTITY_SCOPES)[number], actor);

  const setup = await newPasswordSetup();

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        username: input.username,
        email,
        passwordHash: setup.passwordHash,
        passwordSetTokenHash: setup.tokenHash,
        passwordSetExpiresAt: setup.expiresAt,
        mustChangePassword: true, // every new login chooses its own password first
        employeeId: employee?.id ?? null,
        entityScope,
        roles: { create: roles.map((r) => ({ roleId: r.id })) },
      },
      select: userSelect,
    });
    await logAudit(
      {
        actorUserId: actor.userId,
        action: 'user.create',
        entity: 'User',
        entityId: u.id,
        changes: { username: u.username, employeeId: u.employee?.id ?? null, roles: roles.map((r) => r.name), entityScope: u.entityScope },        ip: actor.ip,
      },
      tx
    );
    await sendMail({ to: u.email, subject: 'Set your VirtuThinko HR portal password', text: setupText(u.username, `${CLIENT_URL}/set-password/${setup.token}`) });
    return u;
  }, { timeout: 30000 }); // the email is sent inside, so allow the mail server time

  // HR never sees the password: the user chooses it from the emailed link
  return { user: present(user), message: `A link to set the password was emailed to ${user.email}` };
}

export async function update(id: number, input: UpdateUserInput, actor: Actor) {
  const before = await prisma.user.findUnique({ where: { id } });
  if (!before) throw new HttpError(404, 'User not found');
  if (id === actor.userId) {
    const widening = input.entityScope !== undefined && input.entityScope !== before.entityScope;
    const relinking = input.employeeId !== undefined && input.employeeId !== before.employeeId;
    if (widening || relinking) throw new HttpError(400, 'You cannot change your own access or linked employee');
  } else {
    await assertCanManage(id, actor);
  }
  if (input.entityScope !== undefined) await checkScope(input.entityScope, actor);
  if (input.employeeId) await checkEmployee(input.employeeId, id);

  const changes = diff(before, input);
  if (Object.keys(changes).length === 0) return getById(id);

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({ where: { id }, data: input, select: userSelect });
    await logAudit({ actorUserId: actor.userId, action: 'user.update', entity: 'User', entityId: id, changes, ip: actor.ip }, tx);
    return u;
  });
  return present(user);
}

export async function setRoles(id: number, roleIds: number[], actor: Actor) {
  if (id === actor.userId) throw new HttpError(400, 'You cannot change your own roles');
  await assertCanManage(id, actor);
  const before = await findOrThrow(id);
  const roles = await checkRoles(roleIds, actor);

  const removingSuper = before.roles.some((r) => r.role.name === SUPER_ADMIN) && !roles.some((r) => r.name === SUPER_ADMIN);
  if (removingSuper) await assertNotLastSuperAdmin(id);

  const user = await prisma.$transaction(async (tx) => {
    await tx.userRole.deleteMany({ where: { userId: id } });
    await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
    await revokeSessions(id, tx); // they sign in again and get the new permissions
    await logAudit(
      {
        actorUserId: actor.userId,
        action: 'user.roles',
        entity: 'User',
        entityId: id,
        changes: { from: before.roles.map((r) => r.role.name), to: roles.map((r) => r.name) },
        ip: actor.ip,
      },
      tx
    );
    return tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
  });
  return present(user);
}

export async function setStatus(id: number, status: 'active' | 'inactive', actor: Actor) {
  if (id === actor.userId) throw new HttpError(400, 'You cannot change your own account status');
  await assertCanManage(id, actor);
  const before = await findOrThrow(id);
  if (before.status === status) throw new HttpError(400, `User is already ${status}`);
  if (status === 'inactive') await assertNotLastSuperAdmin(id);
  if (status === 'active' && before.employee && before.employee.status !== 'active') {
    throw new HttpError(400, 'Cannot activate an account linked to an inactive employee');
  }

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({ where: { id }, data: { status }, select: userSelect });
    if (status === 'inactive') await revokeSessions(id, tx); // signed out everywhere
    await logAudit(
      {
        actorUserId: actor.userId,
        action: status === 'inactive' ? 'user.deactivate' : 'user.activate',
        entity: 'User',
        entityId: id,
        changes: { status: { from: before.status, to: status } },
        ip: actor.ip,
      },
      tx
    );
    return u;
  });
  return present(user);
}

// HR does not see or choose the password: the user gets a link by email and sets their own
export async function resetPassword(id: number, actor: Actor) {
  if (id !== actor.userId) await assertCanManage(id, actor);
  const user = await findOrThrow(id);
  const setup = await newPasswordSetup();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        passwordHash: setup.passwordHash,
        passwordSetTokenHash: setup.tokenHash,
        passwordSetExpiresAt: setup.expiresAt,
        mustChangePassword: true,
      },
    });
    await revokeSessions(id, tx); // the old password stops working straight away
    await sendMail({
      to: user.email,
      subject: 'Set a new password for your VirtuThinko HR portal',
      text: setupText(user.username, `${CLIENT_URL}/set-password/${setup.token}`),
    });
    // the password itself is never written to the audit log
    await logAudit({ actorUserId: actor.userId, action: 'user.password_reset', entity: 'User', entityId: id, ip: actor.ip }, tx);
  }, { timeout: 30000 }); // the email is sent inside, so allow the mail server time

  return { message: `A link to set a new password was emailed to ${user.email}` };
}

// Logged-in user changes their own password
export async function changeOwnPassword(userId: number, currentPassword: string, newPassword: string, ip: string | null) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new HttpError(404, 'User not found');
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'Current password is incorrect');
  }
  if (currentPassword === newPassword) throw new HttpError(400, 'New password must be different');

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false } });
    await revokeSessions(userId, tx); // signs out other devices; the controller gives this device a new session
    await logAudit({ actorUserId: userId, action: 'user.password_change', entity: 'User', entityId: userId, ip }, tx);
  });
  return { message: 'Password changed' };
}