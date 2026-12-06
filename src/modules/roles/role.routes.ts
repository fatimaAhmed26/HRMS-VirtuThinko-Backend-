import { Request, Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth';
import { asyncHandler } from '../../utils/asyncHandler';
import { HttpError } from '../../utils/httpError';
import { parse } from '../../utils/validate';
import { roleSchema } from './role.schema';
import * as service from './role.service';

const router = Router();
router.use(authenticate);

function actorFrom(req: Request): service.RoleActor {
  return { userId: req.user!.id, permissions: req.user!.permissions, ip: req.ip ?? null };
}

function idParam(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid role id');
  return id;
}

router.get('/', requirePermission('role:view', 'user:view'), asyncHandler(async (_req, res) => {
  res.json(await service.list());
}));

router.get('/permissions', requirePermission('role:view', 'role:manage'), asyncHandler(async (_req, res) => {
  res.json(await service.listPermissions());
}));

router.post('/', requirePermission('role:manage'), asyncHandler(async (req, res) => {
  res.status(201).json(await service.create(parse(roleSchema, req.body), actorFrom(req)));
}));

router.put('/:id', requirePermission('role:manage'), asyncHandler(async (req, res) => {
  res.json(await service.update(idParam(req), parse(roleSchema, req.body), actorFrom(req)));
}));

router.delete('/:id', requirePermission('role:manage'), asyncHandler(async (req, res) => {
  res.json(await service.remove(idParam(req), actorFrom(req)));
}));

export default router;
