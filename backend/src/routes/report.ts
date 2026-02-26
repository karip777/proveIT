import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, optionalAuth } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { ApiError } from '../lib/errors';

export const reportRouter = Router();

const reportBodySchema = z.object({
  target_type: z.enum(['CAPTURE', 'PROFILE']).optional(),
  targetType: z.enum(['CAPTURE', 'PROFILE']).optional(),
  target_id: z.string().uuid().optional(),
  targetId: z.string().uuid().optional(),
  reason: z.enum(['INAPPROPRIATE', 'SPAM', 'IMPERSONATION', 'COPYRIGHT', 'OTHER']),
  details: z.string().max(1000).optional(),
}).transform((data) => ({
  targetType: data.targetType ?? data.target_type!,
  targetId: data.targetId ?? data.target_id!,
  reason: data.reason,
  details: data.details,
})).refine((data) => data.targetType && data.targetId, {
  message: 'targetType and targetId are required',
});

const reportSchema = z.object({ body: reportBodySchema });

/**
 * Submit a content/user report (authenticated users).
 * POST /report
 */
reportRouter.post('/', authenticate, validateRequest(reportSchema), async (req, res, next) => {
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

// ==================== Web Report (public, no auth required) ====================

export const webReportRouter = Router();

const webReportSchema = z.object({ body: reportBodySchema });

/**
 * Public web report form submission.
 * POST /report-content  (form-based, redirects back)
 */
webReportRouter.post('/', optionalAuth, validateRequest(webReportSchema), async (req, res, next) => {
  try {
    const { targetType, targetId, reason, details } = req.body;

    if (targetType === 'CAPTURE') {
      const capture = await prisma.capture.findUnique({ where: { id: targetId } });
      if (!capture) throw new ApiError(404, 'Capture not found');
    } else {
      const profile = await prisma.profile.findUnique({ where: { id: targetId } });
      if (!profile) throw new ApiError(404, 'User not found');
    }

    const reporterId = req.user?.id || null;

    // Deduplicate: skip if an identical OPEN report exists from this user
    // (or any anonymous report for the same target+reason within last hour)
    const dedupeWhere = reporterId
      ? { targetType, targetId, reporterId, status: 'OPEN' as const }
      : {
          targetType,
          targetId,
          reporterId: null,
          reason,
          status: 'OPEN' as const,
          createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        };

    const existing = await prisma.moderationItem.findFirst({ where: dedupeWhere });
    if (existing) {
      res.status(201).json({ ok: true });
      return;
    }

    await prisma.moderationItem.create({
      data: {
        targetType,
        targetId,
        reason,
        details: details || null,
        reporterId,
      },
    });

    res.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  }
});
