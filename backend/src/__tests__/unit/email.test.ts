const mockSendMail = jest.fn();

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

jest.mock('../../config', () => ({
  config: {
    smtp: {
      host: 'smtp.test.com',
      port: 587,
      user: 'user@test.com',
      pass: 'secret',
      from: 'ProveIT <noreply@test.com>',
    },
  },
}));

import { sendEmail, sendSuspensionEmail, sendUnsuspensionEmail } from '../../lib/email';

describe('email lib', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('sendEmail', () => {
    it('returns true on successful send', async () => {
      mockSendMail.mockResolvedValue({ messageId: '123' });

      const result = await sendEmail('to@test.com', 'Subject', '<p>Hi</p>');

      expect(result).toBe(true);
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'to@test.com',
          subject: 'Subject',
          html: '<p>Hi</p>',
        }),
      );
    });

    it('returns false when transport throws', async () => {
      mockSendMail.mockRejectedValue(new Error('SMTP error'));

      const result = await sendEmail('to@test.com', 'Fail', '<p>Bad</p>');

      expect(result).toBe(false);
    });
  });

  describe('sendEmail with no SMTP config', () => {
    it('returns false when host is empty', async () => {
      jest.resetModules();

      jest.doMock('nodemailer', () => ({
        createTransport: jest.fn(),
      }));
      jest.doMock('../../config', () => ({
        config: { smtp: { host: '', port: 587, user: '', pass: '', from: '' } },
      }));

      const { sendEmail: sendEmailNoConfig } = await import('../../lib/email');
      const result = await sendEmailNoConfig('to@test.com', 'Sub', '<p>Hi</p>');

      expect(result).toBe(false);
    });
  });

  describe('sendSuspensionEmail', () => {
    it('sends an email with suspension subject and HTML', async () => {
      mockSendMail.mockResolvedValue({ messageId: '456' });

      const result = await sendSuspensionEmail('user@test.com', 'testuser', 'Spam');

      expect(result).toBe(true);
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@test.com',
          subject: expect.stringContaining('suspended'),
        }),
      );
      const html = mockSendMail.mock.calls[0][0].html as string;
      expect(html).toContain('Account Suspended');
      expect(html).toContain('testuser');
      expect(html).toContain('Spam');
    });

    it('uses "there" when username is null', async () => {
      mockSendMail.mockResolvedValue({ messageId: '789' });

      await sendSuspensionEmail('user@test.com', null);

      const html = mockSendMail.mock.calls[0][0].html as string;
      expect(html).toContain('Hi there');
    });

    it('escapes HTML in reason', async () => {
      mockSendMail.mockResolvedValue({ messageId: '101' });

      await sendSuspensionEmail('user@test.com', 'bob', '<script>alert(1)</script>');

      const html = mockSendMail.mock.calls[0][0].html as string;
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });
  });

  describe('sendUnsuspensionEmail', () => {
    it('sends an email with reinstatement subject and HTML', async () => {
      mockSendMail.mockResolvedValue({ messageId: '202' });

      const result = await sendUnsuspensionEmail('user@test.com', 'alice');

      expect(result).toBe(true);
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@test.com',
          subject: expect.stringContaining('reinstated'),
        }),
      );
      const html = mockSendMail.mock.calls[0][0].html as string;
      expect(html).toContain('Account Reinstated');
      expect(html).toContain('alice');
    });
  });
});
