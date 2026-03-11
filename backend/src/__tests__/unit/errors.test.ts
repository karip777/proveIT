import { ApiError, isValidUuid } from '../../lib/errors';

describe('ApiError', () => {
  it('creates an error with status code and message', () => {
    const err = new ApiError(400, 'Bad request');
    expect(err.statusCode).toBe(400);
    expect(err.message).toBe('Bad request');
    expect(err.name).toBe('ApiError');
    expect(err).toBeInstanceOf(Error);
  });

  it('includes optional details', () => {
    const details = { email: ['Invalid format'] };
    const err = new ApiError(422, 'Validation failed', details);
    expect(err.details).toEqual(details);
  });

  it('has no details when not provided', () => {
    const err = new ApiError(500, 'Oops');
    expect(err.details).toBeUndefined();
  });

  describe('static factory methods', () => {
    it.each([
      ['badRequest', 400, 'Bad input'],
      ['unauthorized', 401, 'Unauthorized'],
      ['forbidden', 403, 'Forbidden'],
      ['notFound', 404, 'Not found'],
      ['conflict', 409, 'Already exists'],
      ['tooManyRequests', 429, 'Too many requests'],
      ['internal', 500, 'Internal server error'],
    ] as const)('%s returns status %i', (method, expectedStatus, msg) => {
      const err = (ApiError as unknown as Record<string, (...args: string[]) => ApiError>)[method](msg);
      expect(err.statusCode).toBe(expectedStatus);
      expect(err).toBeInstanceOf(ApiError);
    });

    it('validationError includes details', () => {
      const errors = { name: ['Required'] };
      const err = ApiError.validationError(errors);
      expect(err.statusCode).toBe(422);
      expect(err.details).toEqual(errors);
    });
  });

  it('captures stack trace', () => {
    const err = new ApiError(500, 'test');
    expect(err.stack).toBeDefined();
    expect(err.stack).toContain('errors.test.ts');
  });
});

describe('isValidUuid', () => {
  it('accepts a valid v4 UUID', () => {
    expect(isValidUuid('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')).toBe(true);
  });

  it('accepts uppercase UUIDs', () => {
    expect(isValidUuid('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE')).toBe(true);
  });

  it('rejects empty string', () => {
    expect(isValidUuid('')).toBe(false);
  });

  it('rejects random strings', () => {
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(isValidUuid('12345')).toBe(false);
  });

  it('rejects UUIDs with wrong segment lengths', () => {
    expect(isValidUuid('aaaa-bbbb-cccc-dddd-eeeeeeeeeeee')).toBe(false);
    expect(isValidUuid('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee')).toBe(false);
  });

  it('rejects UUIDs with non-hex characters', () => {
    expect(isValidUuid('gggggggg-hhhh-iiii-jjjj-kkkkkkkkkkkk')).toBe(false);
  });
});
