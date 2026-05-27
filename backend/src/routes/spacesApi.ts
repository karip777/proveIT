import { Router } from 'express';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { ApiError, isValidUuid } from '../lib/errors';

export const spacesApiRouter = Router();

spacesApiRouter.use(authenticate);

const createSpaceSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(80),
  }).strict(),
});

const updateSpaceSchema = z.object({
  body: z.object({
    is_frozen: z.boolean(),
  }).strict(),
});

const addCaptureSchema = z.object({
  body: z.object({
    capture_id: z.string().uuid(),
    comment: z.string().trim().max(2000).optional().nullable(),
  }).strict(),
});

function mediaTypeForMimeType(mimeType: string): 'photo' | 'video' {
  return mimeType.startsWith('video/') ? 'video' : 'photo';
}

function normalizeComment(comment: string | null | undefined): string | null {
  if (!comment) return null;
  const trimmed = comment.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function verifiedCaptureWhere() {
  return {
    verificationStatus: 'VERIFIED' as const,
    hiddenAt: null,
    OR: [
      { profile: { is: null } },
      { profile: { suspendedAt: null } },
    ],
  };
}

async function loadMemberSpace(spaceId: string, userId: string) {
  return prisma.space.findFirst({
    where: {
      id: spaceId,
      members: {
        some: { userId },
      },
    },
    include: spaceIncludeForUser(userId),
  });
}

function spaceIncludeForUser(userId: string) {
  return {
    members: {
      where: { userId },
      select: { role: true },
      take: 1,
    },
    captures: {
      where: {
        capture: verifiedCaptureWhere(),
      },
      orderBy: { addedAt: 'desc' as const },
      include: {
        capture: {
          select: {
            id: true,
            capturedAt: true,
            mimeType: true,
            wordCode: true,
          },
        },
      },
    },
  };
}

type SpaceWithRelations = Awaited<ReturnType<typeof loadMemberSpace>>;
type LoadedSpace = NonNullable<SpaceWithRelations>;

function formatSpace(space: LoadedSpace) {
  const role = space.members[0]?.role ?? 'participant';

  return {
    id: space.id,
    name: space.name,
    visibility: space.visibility,
    is_frozen: space.isFrozen,
    capture_ids: [],
    capture_comments: {},
    shared_captures: space.captures.map((spaceCapture) => ({
      verification_id: spaceCapture.capture.id,
      captured_at: spaceCapture.capture.capturedAt.toISOString(),
      media_type: mediaTypeForMimeType(spaceCapture.capture.mimeType),
      word_code: spaceCapture.capture.wordCode,
      comment: spaceCapture.comment,
    })),
    invite_token: space.inviteToken,
    created_at: space.createdAt.toISOString(),
    membership_role: role,
    creator_user_id: space.creatorUserId,
  };
}

async function requireMemberSpace(spaceId: string, userId: string) {
  const space = await loadMemberSpace(spaceId, userId);
  if (!space) {
    throw new ApiError(404, 'Space not found');
  }
  return space;
}

function requireUuid(id: string, label = 'ID') {
  if (!isValidUuid(id)) {
    throw new ApiError(400, `Invalid ${label}`);
  }
}

spacesApiRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const spaces = await prisma.space.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      include: spaceIncludeForUser(userId),
      orderBy: { createdAt: 'desc' },
    });

    res.json({ spaces: spaces.map(formatSpace) });
  } catch (error) {
    next(error);
  }
});

spacesApiRouter.post('/', validateRequest(createSpaceSchema), async (req, res, next) => {
  try {
    if (!req.userProfile || req.userProfile.isAnonymous) {
      throw new ApiError(403, 'Verified account required to create spaces');
    }

    const userId = req.user!.id;
    const { name } = req.body as { name: string };

    const space = await prisma.space.create({
      data: {
        name,
        creatorUserId: userId,
        inviteToken: randomUUID().toLowerCase(),
        members: {
          create: {
            userId,
            role: 'creator',
          },
        },
      },
      include: spaceIncludeForUser(userId),
    });

    res.status(201).json({ space: formatSpace(space) });
  } catch (error) {
    next(error);
  }
});

spacesApiRouter.post('/invite/:token/accept', async (req, res, next) => {
  try {
    const token = req.params.token.trim().toLowerCase();
    if (!token) {
      throw new ApiError(400, 'Invalid invite token');
    }

    const userId = req.user!.id;
    const existingSpace = await prisma.space.findUnique({
      where: { inviteToken: token },
      select: { id: true },
    });

    if (!existingSpace) {
      throw new ApiError(404, 'Space invite not found');
    }

    await prisma.spaceMember.upsert({
      where: {
        spaceId_userId: {
          spaceId: existingSpace.id,
          userId,
        },
      },
      create: {
        spaceId: existingSpace.id,
        userId,
        role: 'participant',
      },
      update: {},
    });

    const space = await requireMemberSpace(existingSpace.id, userId);
    res.json({ space: formatSpace(space) });
  } catch (error) {
    next(error);
  }
});

spacesApiRouter.patch('/:id', validateRequest(updateSpaceSchema), async (req, res, next) => {
  try {
    requireUuid(req.params.id, 'space ID');

    const userId = req.user!.id;
    const space = await requireMemberSpace(req.params.id, userId);
    if (space.creatorUserId !== userId) {
      throw new ApiError(403, 'Only the space creator can manage this space');
    }

    const { is_frozen: isFrozen } = req.body as { is_frozen: boolean };
    await prisma.space.update({
      where: { id: space.id },
      data: { isFrozen },
    });

    const updatedSpace = await requireMemberSpace(space.id, userId);
    res.json({ space: formatSpace(updatedSpace) });
  } catch (error) {
    next(error);
  }
});

spacesApiRouter.delete('/:id', async (req, res, next) => {
  try {
    requireUuid(req.params.id, 'space ID');

    const userId = req.user!.id;
    const space = await prisma.space.findFirst({
      where: {
        id: req.params.id,
        members: {
          some: { userId },
        },
      },
      select: {
        id: true,
        creatorUserId: true,
      },
    });

    if (!space) {
      throw new ApiError(404, 'Space not found');
    }

    if (space.creatorUserId !== userId) {
      throw new ApiError(403, 'Only the space creator can delete this space');
    }

    await prisma.space.delete({
      where: { id: space.id },
    });

    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

spacesApiRouter.post('/:id/captures', validateRequest(addCaptureSchema), async (req, res, next) => {
  try {
    requireUuid(req.params.id, 'space ID');

    const userId = req.user!.id;
    const space = await requireMemberSpace(req.params.id, userId);
    if (space.isFrozen) {
      throw new ApiError(409, 'Space is frozen');
    }

    const { capture_id: captureId, comment } = req.body as { capture_id: string; comment?: string | null };
    const capture = await prisma.capture.findFirst({
      where: {
        id: captureId,
        userId,
      },
      select: { id: true },
    });

    if (!capture) {
      throw new ApiError(404, 'Capture not found');
    }

    await prisma.spaceCapture.upsert({
      where: {
        spaceId_captureId: {
          spaceId: space.id,
          captureId,
        },
      },
      create: {
        spaceId: space.id,
        captureId,
        addedByUserId: userId,
        comment: normalizeComment(comment),
      },
      update: {
        comment: normalizeComment(comment),
      },
    });

    const updatedSpace = await requireMemberSpace(space.id, userId);
    res.status(201).json({ space: formatSpace(updatedSpace) });
  } catch (error) {
    next(error);
  }
});
