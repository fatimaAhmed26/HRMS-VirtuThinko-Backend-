import { Router } from 'express';
import * as controller from './auth.controller';
import { authenticate } from '../../middleware/auth';
import { loginLimiter, passwordLimiter, refreshLimiter } from '../../middleware/rateLimit';

const router = Router();

router.post('/login', ...loginLimiter, controller.login);
router.post('/refresh', refreshLimiter, controller.refresh);
router.post('/set-password', passwordLimiter, controller.setPassword); // emailed link; no sign-in needed
router.post('/logout', controller.logout);
router.get('/me', authenticate, controller.me);
router.get('/employee-match', authenticate, controller.employeeMatch);
router.post('/link-employee', authenticate, controller.linkEmployee);

export default router;