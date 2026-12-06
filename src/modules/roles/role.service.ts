import prisma from '../../config/prisma';
import { HttpError } from '../../utils/httpError';
import { logAudit } from '../../utils/audit';
import { revokeSessions } from '../auth/auth.service';
import type { RoleInput } from './role.schema';

export interface RoleActor {
  userId: number;
  permissions: string[];
  ip: string | null;
}

const SUPER_ADMIN = 'Super Admin';
const BUILT_IN = ['Super Admin', 'HR Admin', 'HR Officer', 'Payroll Officer', 'Manager', 'Employee'];

const roleInclude = {
  permissions: { select: { permission: { select: { name: true } } } },
  _count: { select: { users: true } },
} as const;

type RoleRow = {
  id: number;
  name: string;
  description: string | null;
  permissions: { permission: { name: string } }[];
  _count: { users: number };
};

function present(r: RoleRow) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    builtIn: BUILT_IN.includes(r.name),
    userCount: r._count.users,
    permissions: r.permissions.map((p) => p.permission.name),
  };
}

export async function list() {
  const roles = await prisma.role.findMany({ orderBy: { id: 'asc' }, include: roleInclude });
  return roles.map(present);
}

export function listPermissions() {
  return prisma.permission.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, description: true } });
}

// Nobody can hand out access they do not have themselves
async function checkPermissions(names: string[], actor: RoleActor) {
  const unique = [...new Set(names)];
  const found = await prisma.permission.findMany({ where: { name: { in: unique } }, select: { id: true, name: true } });
  if (found.length !== unique.length) throw new HttpError(400, 'One or more permissions do not exist');
  const notHeld = unique.filter((p) => !actor.permissions.includes(p));
  if (notHeld.length) throw new HttpError(403, `You cannot grant permissions you do not have: ${notHeld.join(', ')}`);
  return found;
}

async function checkName(name: string, exceptId?: number) {
  const clash = await prisma.role.findUnique({ where: { name } });
  if (clash && clash.id !== exceptId) throw new HttpError(409, 'A role with this name already exists');
}

async function findOrThrow(id: number) {
  const role = await prisma.role.findUnique({ where: { id }, include: roleInclude });
  if (!role) throw new HttpError(404, 'Role not found');
  return role;
}

async function assertEditable(role: RoleRow, actor: RoleActor) {
  if (role.name === SUPER_ADMIN) throw new HttpError(400, 'The Super Admin role always has full access and cannot be changed');
  const holds = await prisma.userRole.findFirst({ where: { userId: actor.userId, roleId: role.id } });
  if (holds) throw new HttpError(400, 'You cannot change a role that you hold yourself');
}

export async function create(input: RoleInput, actor: RoleActor) {
  await checkName(input.name);
  const perms = await checkPermissions(input.permissions, actor);

  const role = await prisma.$transaction(async (tx) => {
    const r = await tx.role.create({
      data: {
        name: input.name,
        description: input.description || null,
        permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
      },
      include: roleInclude,
    });
    await logAudit(
      { actorUserId: actor.userId, action: 'role.create', entity: 'Role', entityId: r.id, changes: { name: r.name, permissions: perms.map((p) => p.name) }, ip: actor.ip },
      tx
    );
    return r;
  });
  return present(role);
}

export async function update(id: number, input: RoleInput, actor: RoleActor) {
  const before = await findOrThrow(id);
  await assertEditable(before, actor);
  if (BUILT_IN.includes(before.name) && input.name !== before.name) throw new HttpError(400, 'Built-in roles cannot be renamed');
  await checkName(input.name, id);
  const perms = await checkPermissions(input.permissions, actor);

  const role = await prisma.$transaction(async (tx) => {
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    await tx.role.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description || null,
        permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
      },
    });
    // everyone with this role signs in again and gets the new permissions
    const holders = await tx.userRole.findMany({ where: { roleId: id }, select: { userId: true } });
    for (const h of holders) await revokeSessions(h.userId, tx);
    await logAudit(
      {
        actorUserId: actor.userId,
        action: 'role.update',
        entity: 'Role',
        entityId: id,
        changes: {
          name: { from: before.name, to: input.name },
          permissions: { from: before.permissions.map((p) => p.permission.name), to: perms.map((p) => p.name) },
        },
        ip: actor.ip,
      },
      tx
    );
    return tx.role.findUniqueOrThrow({ where: { id }, include: roleInclude });
  });
  return present(role);
}

export async function remove(id: number, actor: RoleActor) {
  const role = await findOrThrow(id);
  if (BUILT_IN.includes(role.name)) throw new HttpError(400, 'Built-in roles cannot be deleted');
  if (role._count.users > 0) throw new HttpError(400, 'Remove this role from all users before deleting it');

  await prisma.$transaction(async (tx) => {
    await tx.role.delete({ where: { id } });
    await logAudit({ actorUserId: actor.userId, action: 'role.delete', entity: 'Role', entityId: id, changes: { name: role.name }, ip: actor.ip }, tx);
  });
  return { message: `Role "${role.name}" deleted` };
}
