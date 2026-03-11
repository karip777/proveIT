import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { ApiError } from '../lib/errors';
import { supabaseAdmin } from '../lib/supabase';
import { sendSuspensionEmail, sendUnsuspensionEmail } from '../lib/email';

export const adminRouter = Router();

adminRouter.use(authenticate);
adminRouter.use(requireRole('admin', 'moderator'));

// ==================== Schemas ====================

const queueQuerySchema = z.object({
  query: z.object({
    status: z.enum(['OPEN', 'REVIEWED', 'DISMISSED']).optional(),
    targetType: z.enum(['CAPTURE', 'PROFILE']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

const resolveSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    action: z.enum(['dismiss', 'hide_capture', 'suspend_user', 'unsuspend_user']),
    note: z.string().max(500).optional(),
  }),
});

const userListSchema = z.object({
  query: z.object({
    search: z.string().max(100).optional(),
    role: z.enum(['user', 'moderator', 'admin']).optional(),
    suspended: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

const updateUserSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    role: z.enum(['user', 'moderator', 'admin']).optional(),
    suspended: z.boolean().optional(),
    suspensionReason: z.string().max(500).optional(),
  }),
});

const captureListSchema = z.object({
  query: z.object({
    hidden: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

const captureActionSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    hidden: z.boolean(),
  }),
});

// ==================== Moderation Queue ====================

/**
 * List moderation items (paginated, filterable).
 * GET /admin/queue
 */
adminRouter.get('/queue', validateRequest(queueQuerySchema), async (req, res, next) => {
  try {
    const { status, targetType, page, limit } = req.query as unknown as {
      status?: string; targetType?: string; page: number; limit: number;
    };

    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (targetType) where.targetType = targetType;

    const [items, total] = await Promise.all([
      prisma.moderationItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          reporter: { select: { id: true, username: true, displayName: true } },
          reviewer: { select: { id: true, username: true, displayName: true } },
        },
      }),
      prisma.moderationItem.count({ where }),
    ]);

    res.json({
      items: items.map((i) => ({
        id: i.id,
        target_type: i.targetType,
        target_id: i.targetId,
        reason: i.reason,
        details: i.details,
        status: i.status,
        reporter: i.reporter
          ? { id: i.reporter.id, username: i.reporter.username, display_name: i.reporter.displayName }
          : null,
        reviewer: i.reviewer
          ? { id: i.reviewer.id, username: i.reviewer.username, display_name: i.reviewer.displayName }
          : null,
        reviewed_at: i.reviewedAt?.toISOString() || null,
        action_taken: i.actionTaken,
        created_at: i.createdAt.toISOString(),
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Get a single moderation item with enriched target details.
 * GET /admin/queue/:id
 */
adminRouter.get('/queue/:id', async (req, res, next) => {
  try {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(req.params.id)) {
      throw new ApiError(400, 'Invalid moderation item ID');
    }

    const item = await prisma.moderationItem.findUnique({
      where: { id: req.params.id },
      include: {
        reporter: { select: { id: true, username: true, displayName: true } },
        reviewer: { select: { id: true, username: true, displayName: true } },
      },
    });

    if (!item) throw new ApiError(404, 'Moderation item not found');

    let target: Record<string, unknown> | null = null;
    if (item.targetType === 'CAPTURE') {
      target = await prisma.capture.findUnique({
        where: { id: item.targetId },
        select: {
          id: true, filePath: true, mimeType: true, verificationStatus: true,
          hiddenAt: true, capturedAt: true,
          profile: { select: { id: true, username: true, displayName: true } },
        },
      });
    } else {
      target = await prisma.profile.findUnique({
        where: { id: item.targetId },
        select: {
          id: true, username: true, displayName: true, role: true,
          suspendedAt: true, createdAt: true,
        },
      });
    }

    res.json({
      id: item.id,
      target_type: item.targetType,
      target_id: item.targetId,
      reason: item.reason,
      details: item.details,
      status: item.status,
      reporter: item.reporter
        ? { id: item.reporter.id, username: item.reporter.username, display_name: item.reporter.displayName }
        : null,
      reviewer: item.reviewer
        ? { id: item.reviewer.id, username: item.reviewer.username, display_name: item.reviewer.displayName }
        : null,
      reviewed_at: item.reviewedAt?.toISOString() || null,
      action_taken: item.actionTaken,
      created_at: item.createdAt.toISOString(),
      target,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Resolve a moderation item.
 * PATCH /admin/queue/:id
 */
adminRouter.patch('/queue/:id', validateRequest(resolveSchema), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { action, note } = req.body;
    const reviewerId = req.user!.id;

    const item = await prisma.moderationItem.findUnique({ where: { id } });
    if (!item) throw new ApiError(404, 'Moderation item not found');
    if (item.status !== 'OPEN') throw new ApiError(400, 'Item already resolved');

    let actionTaken = '';

    switch (action) {
      case 'dismiss':
        actionTaken = 'Dismissed';
        await prisma.moderationItem.update({
          where: { id },
          data: {
            status: 'DISMISSED',
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
            actionTaken: note ? `Dismissed: ${note}` : 'Dismissed',
          },
        });
        break;

      case 'hide_capture':
        if (item.targetType !== 'CAPTURE') {
          throw new ApiError(400, 'hide_capture only applies to CAPTURE targets');
        }
        await prisma.capture.update({
          where: { id: item.targetId },
          data: { hiddenAt: new Date() },
        });
        actionTaken = 'Capture hidden';
        await prisma.moderationItem.update({
          where: { id },
          data: {
            status: 'REVIEWED',
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
            actionTaken: note ? `Capture hidden: ${note}` : 'Capture hidden',
          },
        });
        break;

      case 'suspend_user': {
        const targetUserId = item.targetType === 'PROFILE'
          ? item.targetId
          : (await prisma.capture.findUnique({ where: { id: item.targetId }, select: { userId: true } }))?.userId;

        if (!targetUserId) throw new ApiError(400, 'Could not determine user');

        const suspendedProfile = await prisma.profile.update({
          where: { id: targetUserId },
          data: { suspendedAt: new Date(), suspensionReason: note || null },
          select: { username: true, suspensionReason: true },
        });
        actionTaken = `User ${targetUserId} suspended`;

        // Send email notification (fire-and-forget)
        supabaseAdmin.auth.admin.getUserById(targetUserId).then(({ data: authData }) => {
          const email = authData?.user?.email;
          if (email) sendSuspensionEmail(email, suspendedProfile.username, suspendedProfile.suspensionReason);
        }).catch(() => { /* best-effort */ });

        await prisma.moderationItem.update({
          where: { id },
          data: {
            status: 'REVIEWED',
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
            actionTaken: note ? `User suspended: ${note}` : actionTaken,
          },
        });
        break;
      }

      case 'unsuspend_user': {
        const targetUserId = item.targetType === 'PROFILE'
          ? item.targetId
          : (await prisma.capture.findUnique({ where: { id: item.targetId }, select: { userId: true } }))?.userId;

        if (!targetUserId) throw new ApiError(400, 'Could not determine user');

        const unsuspendedProfile = await prisma.profile.update({
          where: { id: targetUserId },
          data: { suspendedAt: null, suspensionReason: null },
          select: { username: true },
        });
        actionTaken = `User ${targetUserId} unsuspended`;

        // Send email notification (fire-and-forget)
        supabaseAdmin.auth.admin.getUserById(targetUserId).then(({ data: authData }) => {
          const email = authData?.user?.email;
          if (email) sendUnsuspensionEmail(email, unsuspendedProfile.username);
        }).catch(() => { /* best-effort */ });

        await prisma.moderationItem.update({
          where: { id },
          data: {
            status: 'REVIEWED',
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
            actionTaken: note ? `User unsuspended: ${note}` : actionTaken,
          },
        });
        break;
      }
    }

    res.json({ ok: true, action_taken: actionTaken });
  } catch (error) {
    next(error);
  }
});

// ==================== User Management (admin only) ====================

/**
 * List users.
 * GET /admin/users
 */
adminRouter.get('/users', requireRole('admin'), validateRequest(userListSchema), async (req, res, next) => {
  try {
    const { search, role, suspended, page, limit } = req.query as unknown as {
      search?: string; role?: string; suspended?: string; page: number; limit: number;
    };

    const where: Record<string, unknown> = {};

    if (search) {
      where.OR = [
        { username: { contains: search, mode: 'insensitive' } },
        { displayName: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (role) where.role = role;
    if (suspended === 'true') where.suspendedAt = { not: null };
    if (suspended === 'false') where.suspendedAt = null;

    const [users, total] = await Promise.all([
      prisma.profile.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, username: true, displayName: true, role: true,
          isAnonymous: true, suspendedAt: true, deletedAt: true, createdAt: true,
          _count: { select: { captures: true } },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    res.json({
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        role: u.role,
        is_anonymous: u.isAnonymous,
        suspended_at: u.suspendedAt?.toISOString() || null,
        deleted_at: u.deletedAt?.toISOString() || null,
        created_at: u.createdAt.toISOString(),
        capture_count: u._count.captures,
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Update a user (role, suspend/unsuspend).
 * PATCH /admin/users/:id
 */
adminRouter.patch('/users/:id', requireRole('admin'), validateRequest(updateUserSchema), async (req, res, next) => {
  try {
    const targetId = req.params.id;
    const { role, suspended, suspensionReason } = req.body;

    if (targetId === req.user!.id && role !== undefined) {
      throw new ApiError(400, 'You cannot change your own role');
    }

    const data: Record<string, unknown> = {};
    if (role !== undefined) data.role = role;
    if (suspended === true) {
      data.suspendedAt = new Date();
      if (suspensionReason) data.suspensionReason = suspensionReason;
    }
    if (suspended === false) {
      data.suspendedAt = null;
      data.suspensionReason = null;
    }

    const profile = await prisma.profile.update({
      where: { id: targetId },
      data,
      select: {
        id: true, username: true, displayName: true, role: true,
        suspendedAt: true, suspensionReason: true, deletedAt: true, createdAt: true,
      },
    });

    // Send email notification (fire-and-forget)
    if (suspended === true || suspended === false) {
      supabaseAdmin.auth.admin.getUserById(targetId).then(({ data: authData }) => {
        const email = authData?.user?.email;
        if (!email) return;
        if (suspended) {
          sendSuspensionEmail(email, profile.username, profile.suspensionReason);
        } else {
          sendUnsuspensionEmail(email, profile.username);
        }
      }).catch(() => { /* best-effort */ });
    }

    res.json({
      id: profile.id,
      username: profile.username,
      display_name: profile.displayName,
      role: profile.role,
      suspended_at: profile.suspendedAt?.toISOString() || null,
      suspension_reason: profile.suspensionReason || null,
      deleted_at: profile.deletedAt?.toISOString() || null,
      created_at: profile.createdAt.toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

// ==================== Capture Management ====================

/**
 * List captures (including hidden, for review).
 * GET /admin/captures
 */
adminRouter.get('/captures', validateRequest(captureListSchema), async (req, res, next) => {
  try {
    const { hidden, page, limit } = req.query as unknown as {
      hidden?: string; page: number; limit: number;
    };

    const where: Record<string, unknown> = {};
    if (hidden === 'true') where.hiddenAt = { not: null };
    if (hidden === 'false') where.hiddenAt = null;

    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where,
        orderBy: { uploadedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, filePath: true, mimeType: true, verificationStatus: true,
          hiddenAt: true, uploadedAt: true, capturedAt: true,
          profile: { select: { id: true, username: true, displayName: true } },
        },
      }),
      prisma.capture.count({ where }),
    ]);

    res.json({
      captures: captures.map((c) => ({
        id: c.id,
        file_path: c.filePath,
        mime_type: c.mimeType,
        verification_status: c.verificationStatus,
        hidden_at: c.hiddenAt?.toISOString() || null,
        uploaded_at: c.uploadedAt.toISOString(),
        captured_at: c.capturedAt.toISOString(),
        profile: c.profile ? {
          id: c.profile.id,
          username: c.profile.username,
          display_name: c.profile.displayName,
        } : null,
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Hide / unhide a capture.
 * PATCH /admin/captures/:id
 */
adminRouter.patch('/captures/:id', validateRequest(captureActionSchema), async (req, res, next) => {
  try {
    const { hidden } = req.body;

    const capture = await prisma.capture.update({
      where: { id: req.params.id },
      data: { hiddenAt: hidden ? new Date() : null },
      select: { id: true, hiddenAt: true },
    });

    res.json({
      id: capture.id,
      hidden_at: capture.hiddenAt?.toISOString() || null,
    });
  } catch (error) {
    next(error);
  }
});

// ==================== Dashboard Stats ====================

/**
 * Aggregated moderation stats.
 * GET /admin/stats
 */
adminRouter.get('/stats', async (_req, res, next) => {
  try {
    const [
      openReports,
      reviewedReports,
      totalUsers,
      suspendedUsers,
      deletedUsers,
      totalCaptures,
      hiddenCaptures,
    ] = await Promise.all([
      prisma.moderationItem.count({ where: { status: 'OPEN' } }),
      prisma.moderationItem.count({ where: { status: { in: ['REVIEWED', 'DISMISSED'] } } }),
      prisma.profile.count({ where: { deletedAt: null } }),
      prisma.profile.count({ where: { suspendedAt: { not: null }, deletedAt: null } }),
      prisma.profile.count({ where: { deletedAt: { not: null } } }),
      prisma.capture.count(),
      prisma.capture.count({ where: { hiddenAt: { not: null } } }),
    ]);

    res.json({
      open_reports: openReports,
      reviewed_reports: reviewedReports,
      total_users: totalUsers,
      suspended_users: suspendedUsers,
      deleted_users: deletedUsers,
      total_captures: totalCaptures,
      hidden_captures: hiddenCaptures,
    });
  } catch (error) {
    next(error);
  }
});
