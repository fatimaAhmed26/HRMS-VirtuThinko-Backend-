import { Response, Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth';
import { asyncHandler } from '../../utils/asyncHandler';
import { parse } from '../../utils/validate';
import { HttpError } from '../../utils/httpError';
import * as service from './signature.service';
import { employeeQuerySchema, signSchema } from './signature.schema';

function idOf(value: unknown, label: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Invalid ${label}`);
  return id;
}

// The link token is 64 hex characters; anything else is simply not a valid link
function tokenOf(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new HttpError(404, 'This link is not valid');
  return value;
}

// A PDF response. The ASCII name keeps old browsers happy; filename* carries the full name.
function sendPdf(res: Response, buffer: Buffer, name: string, disposition: 'inline' | 'attachment') {
  const ascii = name.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buffer);
}

// ───── HR (signed in) ─────
export const signatureRouter = Router();
signatureRouter.use(authenticate);

signatureRouter.get('/', requirePermission('document:view'), asyncHandler(async (req, res) => {
  const { employeeId } = parse(employeeQuerySchema, req.query);
  res.json(await service.list(employeeId, req.user!));
}));

signatureRouter.post('/:id/cancel', requirePermission('document:upload'), asyncHandler(async (req, res) => {
  res.json(await service.cancel(idOf(req.params.id, 'signature id'), req.user!, req.ip ?? null));
}));

// The signed PDF: the document with the employee's signature and date on it
signatureRouter.get('/:id/signed-copy', requirePermission('document:view'), asyncHandler(async (req, res) => {
  const file = await service.signedCopy(idOf(req.params.id, 'signature id'), req.user!);
  sendPdf(res, file.buffer, file.name, 'attachment');
}));

// ───── public (no sign-in) ─────
export const publicSignatureRouter = Router();

publicSignatureRouter.get('/:token', asyncHandler(async (req, res) => {
  res.json(await service.publicInfo(tokenOf(req.params.token)));
}));

// The document as sent, or the signed copy once the employee has signed
publicSignatureRouter.get('/:token/document', asyncHandler(async (req, res) => {
  const file = await service.publicDocument(tokenOf(req.params.token));
  sendPdf(res, file.buffer, file.name, 'inline');
}));

publicSignatureRouter.post('/:token/sign', asyncHandler(async (req, res) => {
  const input = parse(signSchema, req.body ?? {});
  res.json(await service.publicSign(tokenOf(req.params.token), input, req.ip ?? null));
}));
