import crypto from 'node:crypto';

const TOKEN_PREFIX = 'bf1';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

const fallbackSecret = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const configured = process.env['SESSION_SECRET'];
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return fallbackSecret;
}

export interface PasskeySessionPayload {
  uid: string;
  userId: number;
  provider: 'passkey';
  iat: number;
  exp: number;
}

function sign(unsigned: string): Buffer {
  return crypto.createHmac('sha256', getSigningKey()).update(unsigned).digest();
}

export function createPasskeySessionToken(userId: number, uid: string): {
  token: string;
  expiresAt: number;
} {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SECONDS;
  const payload: PasskeySessionPayload = {
    uid,
    userId,
    provider: 'passkey',
    iat: now,
    exp,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const unsigned = `${TOKEN_PREFIX}.${body}`;
  const sig = sign(unsigned).toString('base64url');
  return {
    token: `${unsigned}.${sig}`,
    expiresAt: exp * 1000,
  };
}

export function verifyPasskeySessionToken(token: string): PasskeySessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;

  const unsigned = `${parts[0]}.${parts[1]}`;
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }

  const expectedSig = sign(unsigned);
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Partial<PasskeySessionPayload>;
    if (
      typeof parsed.uid !== 'string' ||
      parsed.uid.length === 0 ||
      parsed.uid.length > 128 ||
      typeof parsed.userId !== 'number' ||
      !Number.isInteger(parsed.userId) ||
      parsed.userId <= 0 ||
      parsed.provider !== 'passkey' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as PasskeySessionPayload;
  } catch {
    return null;
  }
}
