import { CookieOptions, RequestHandler } from 'express';
import { z } from 'zod';
import * as authService from './auth.service';
import prisma from '../../config/prisma';
import { passwordSchema } from '../../utils/password';

const loginSchema = z.object({
  identifier: z.string().trim().min(1), // username OR email
  password: z.string().min(1),
});

export const REFRESH_COOKIE = 'refreshToken';
export const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

export const login: RequestHandler = async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Username/email and password are required' });
      return;
    }

    const { accessToken, refreshToken, user } = await authService.login(
      parsed.data.identifier,
      parsed.data.password
    );

    res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user });
  } catch (err) {
    next(err);
  }
};

export const refresh: RequestHandler = async (req, res, next) => {
  try {
    const { accessToken, refreshToken, user } = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
    res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user });
  } catch (err) {
    next(err);
  }
};

export const logout: RequestHandler = async (req, res, next) => {
  try {
    await authService.logout(req.cookies?.[REFRESH_COOKIE]); // the old refresh token can't be reused
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    res.json({ message: 'Logged out' });
  } catch (err) {
    next(err);
  }
};

export const me: RequestHandler = async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, username: true, email: true, employeeId: true, lastLoginAt: true, mustChangePassword: true },
    });
    res.json({ ...user, roles: req.user!.roles, permissions: req.user!.permissions });
  } catch (err) {
    next(err);
  }
};

const setPasswordSchema = z.object({
  token: z.string().min(20),
  password: passwordSchema,
});

export const setPassword: RequestHandler = async (req, res, next) => {
  try {
    const parsed = setPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Invalid request' });
      return;
    }
    await authService.setPassword(parsed.data.token, parsed.data.password);
    res.json({ message: 'Password set. You can sign in now.' });
  } catch (err) {
    next(err);
  }
};

export const employeeMatch: RequestHandler = async (req, res, next) => {
  try {
    res.json(await authService.employeeMatch(req.user!.id));
  } catch (err) {
    next(err);
  }
};

const linkSchema = z.object({ employeeId: z.number().int().positive() });

// Linking changes what the token says, so this session gets a new one (as after a password change)
export const linkEmployee: RequestHandler = async (req, res, next) => {
  try {
    const parsed = linkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'employeeId is required' });
      return;
    }
    await authService.linkOwnEmployee(req.user!.id, parsed.data.employeeId, req.ip ?? null);
    const { accessToken, refreshToken, user } = await authService.sessionFor(req.user!.id);
    res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user });
  } catch (err) {
    next(err);
  }
};
