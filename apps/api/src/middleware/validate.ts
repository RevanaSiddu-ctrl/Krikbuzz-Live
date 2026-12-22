import type { NextFunction, Request, Response } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import { ValidationError } from '../utils/errors.js';

export function validateBody<Output, Input = Output>(
  schema: ZodType<Output, ZodTypeDef, Input>,
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details: Record<string, string[]> = {};
      for (const issue of result.error.issues) {
        const key = issue.path.length > 0 ? issue.path.join('.') : 'body';
        const existing = details[key] ?? [];
        existing.push(issue.message);
        details[key] = existing;
      }

      const firstMessage = result.error.issues[0]?.message ?? 'Invalid request payload';
      next(new ValidationError(firstMessage, details));
      return;
    }

    req.body = result.data;
    next();
  };
}
