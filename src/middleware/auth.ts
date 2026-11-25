import { NextFunction, Request, Response } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';

interface AccessPayload extends JwtPayload {
  employeeId: number | null;
  roles: string[];
  permissions: string[];
  mustChangePassword?: boolean;
}

// Until the user has chosen their own password, only these calls work; anything else gets PASSWORD_CHANGE_REQUIRED
const PASSWORD_CHANGE_ALLOWED = new Set(['/api/users/me/password', '/api/auth/me']);

// Verifies "Authorization: Bearer <token>" and puts the user on req.user
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ message: 'Not authenticated' });
    return;
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET as string, { algorithms: ['HS256'] }) as AccessPayload;
    req.user = {
      id: Number(payload.sub),
      employeeId: payload.employeeId,
      roles: payload.roles,
      permissions: payload.permissions,
      mustChangePassword: payload.mustChangePassword === true,
    };
  } catch {
    res.status(401).json({ message: 'Invalid or expired token' });
    return;
  }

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
