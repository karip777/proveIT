import { prismaMock } from '../helpers/mocks';
import { backfillLegacyVerifiedPendingCaptures } from '../../services/verificationStatusBackfill';

describe('verificationStatusBackfill', () => {
  it('promotes legacy verified pending captures to VERIFIED', async () => {
    prismaMock.capture.updateMany.mockResolvedValue({ count: 3 });

    const count = await backfillLegacyVerifiedPendingCaptures();

    expect(count).toBe(3);
    expect(prismaMock.capture.updateMany).toHaveBeenCalledWith({
      where: {
        verificationStatus: 'PENDING',
        verified: true,
      },
      data: {
        verificationStatus: 'VERIFIED',
      },
    });
  });
});
