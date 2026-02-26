import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { ApiError } from '../lib/errors';

export const reportRouter = Router();

reportRouter.use(authenticate);

const reportSchema = z.object({
  body: z.object({
    targetType: z.enum(['CAPTURE', 'PROFILE']),
    targetId: z.string().uuid(),
    reason: z.enum(['INAPPROPRIATE', 'SPAM', 'IMPERSONATION', 'COPYRIGHT', 'OTHER']),
    details: z.string().max(1000).optional(),
  }),
});

/**
 * Submit a content/user report.
 * POST /report
 */
reportRouter.post('/', validateRequest(reportSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const { targetType, targetId, reason, details } = req.body;

    if (targetType === 'CAPTURE') {
      const capture = await prisma.capture.findUnique({ where: { id: targetId } });
      if (!capture) throw new ApiError(404, 'Capture not found');
    } else {
      const profile = await prisma.profile.findUnique({ where: { id: targetId } });
      if (!profile) throw new ApiError(404, 'User not found');
    }

    if (targetType === 'PROFILE' && targetId === userId) {
      throw new ApiError(400, 'You cannot report yourself');
    }

    const existing = await prisma.moderationItem.findFirst({
      where: {
        targetType,
        targetId,
        reporterId: userId,
        status: 'OPEN',
      },
    });

    if (existing) {
      throw new ApiError(409, 'You have already reported this item');
    }

    const item = await prisma.moderationItem.create({
      data: {
        targetType,
        targetId,
        reason,
        details: details || null,
        reporterId: userId,
      },
    });

    res.status(201).json({
      id: item.id,
      status: item.status,
      created_at: item.createdAt.toISOString(),
    });
  } catch (error) {
    next(error);
  }
});
