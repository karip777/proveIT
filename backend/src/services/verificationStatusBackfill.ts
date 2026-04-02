import { prisma } from '../lib/prisma';

export async function backfillLegacyVerifiedPendingCaptures(): Promise<number> {
  const result = await prisma.capture.updateMany({
    where: {
      verificationStatus: 'PENDING',
      verified: true,
    },
    data: {
      verificationStatus: 'VERIFIED',
    },
  });

  return result.count;
}
