import { Router } from 'express';
import { authenticate, authorizeRole } from '../../middleware/auth.js';

export const adminRouter = Router();

adminRouter.get('/status', authenticate, authorizeRole('admin'), (req, res) => {
  res.status(200).json({
    status: 'ok',
    scope: 'admin',
    operator: req.user,
    checkedAt: new Date().toISOString(),
  });
});
