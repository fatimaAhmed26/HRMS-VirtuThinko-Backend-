import { NextFunction, Request, Response } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import prisma from '../config/prisma';

interface AccessPayload extends JwtPayload {
  ver?: number;
  employeeId: number | null;
  roles: string[];
  permissions: string[];
  mustChangePassword?: boolean;
}

// Until the user has chosen their own password, only these calls work; anything else gets PASSWORD_CHANGE_REQUIRED
const PASSWORD_CHANGE_ALLOWED = new Set(['/api/users/me/password', '/api/auth/me']);

// Verifies "Authorization: Bearer <token>" and puts the user on req.user
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ message: 'Not authenticated' });
    return;
  }

  let payload: AccessPayload;
  try {
    payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET as string, { algorithms: ['HS256'] }) as AccessPayload;
  } catch {
    res.status(401).json({ message: 'Invalid or expired token' });
    return;
  }

  // A deactivated account, a role change or a password reset ends the session straight away, not after 15 minutes
  try {
    const current = await prisma.user.findUnique({ where: { id: Number(payload.sub) }, select: { status: true, tokenVersion: true } });
    if (!current || current.status !== 'active' || payload.ver !== current.tokenVersion) {
      res.status(401).json({ message: 'Session ended - please sign in again' });
      return;
    }
  } catch (err) {
    next(err);
    return;
  }

  req.user = {
    id: Number(payload.sub),
    employeeId: payload.employeeId,
    roles: payload.roles,
    permissions: payload.permissions,
    mustChangePassword: payload.mustChangePassword === true,
  };

  if (req.user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(req.originalUrl.split('?')[0])) {
    res.status(403).json({ message: 'Choose your own password before continuing', code: 'PASSWORD_CHANGE_REQUIRED' });
    return;
  }
  next();
}

// Usage: router.get('/', authenticate, requirePermission('employee:view'), handler)
export function requirePermission(...required: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: 'Not authenticated' });
      return;
    }
    const allowed = required.some((p) => req.user!.permissions.includes(p));
    if (!allowed) {
      res.status(403).json({ message: 'You do not have permission for this action' });
      return;
    }
    next();
  };
}
