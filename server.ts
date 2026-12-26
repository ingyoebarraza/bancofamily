import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  consumeWebAuthnChallenge,
  createEntriesBulkForUser,
  createEntryForUser,
  createMovementForUser,
  createMovementsBulkForUser,
  createPasskeyCredential,
  createPasskeyUser,
  createProjectForUser,
  createProjectsBulkForUser,
  deleteEntryForUser,
  deleteMovementForUser,
  deleteProjectForUser,
  getEntriesForUser,
  getMovementsForUser,
  getPasskeyCredentialById,
  getPasskeyCredentialsForUser,
  getProjectsForUser,
  getSettingsForUser,
  getUserById,
  saveWebAuthnChallenge,
  updateEntryForUser,
  updateMovementForUser,
  updatePasskeyCounter,
  updateProjectForUser,
  upsertSettingsForUser,
  type EntryCurrency,
  type EntryInput,
  type EntryKind,
  type MovementInput,
  type MovementType,
  type ProjectInput,
  type ProjectStatus,
} from './src/db/queries.ts';
import { createPasskeySessionToken } from './src/lib/session.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env['PORT']) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

const ALLOWED_KINDS = new Set<EntryKind>([
  'ingreso',
  'gasto',
  'deuda',
  'ahorro',
  'cuenta',
]);
const ALLOWED_CURRENCIES = new Set<EntryCurrency>(['CLP', 'COP', 'USD']);
const ALLOWED_ICONS = new Set<string>([
  'wallet',
  'landmark',
  'piggy-bank',
  'banknote',
  'coins',
  'hand-coins',
  'badge-dollar-sign',
  'circle-dollar-sign',
  'credit-card',
  'receipt',
  'briefcase',
  'trending-up',
  'home',
  'building-2',
  'building',
  'map-pin',
  'shopping-cart',
  'utensils',
  'school',
  'graduation-cap',
  'book-open',
  'baby',
  'gamepad-2',
  'plane',
  'car',
  'bus',
  'zap',
  'wifi',
  'smartphone',
  'heart-pulse',
  'shield',
  'shirt',
  'gift',
  'target',
  'star',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_AMOUNT = 1e13 - 1;

function parseEntryInput(raw: unknown): EntryInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const kind = typeof obj['kind'] === 'string' ? obj['kind'] : '';
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  const amount = Number(obj['amount']);
  const currency = typeof obj['currency'] === 'string' ? obj['currency'] : '';
  const rawIcon = typeof obj['icon'] === 'string' ? obj['icon'] : 'wallet';
  const noteRaw = obj['note'];

  if (!ALLOWED_KINDS.has(kind as EntryKind)) return null;
  if (!name || name.length > 80) return null;
  if (!Number.isFinite(amount) || Math.abs(amount) > MAX_AMOUNT) return null;
  if (!ALLOWED_CURRENCIES.has(currency as EntryCurrency)) return null;

  let monthly: number | null = null;
  if (kind === 'deuda' && obj['monthly'] !== null && obj['monthly'] !== undefined && obj['monthly'] !== '') {
    const parsedMonthly = Number(obj['monthly']);
    if (!Number.isFinite(parsedMonthly) || Math.abs(parsedMonthly) > MAX_AMOUNT) {
      return null;
    }
    monthly = parsedMonthly;
  }

  let note: string | null = null;
  if (typeof noteRaw === 'string') {
    const trimmed = noteRaw.trim();
    if (trimmed.length > 200) return null;
    note = trimmed || null;
  } else if (noteRaw !== null && noteRaw !== undefined) {
    return null;
  }

  return {
    kind: kind as EntryKind,
    name,
    amount,
    monthly,
    currency: currency as EntryCurrency,
    icon: ALLOWED_ICONS.has(rawIcon) ? rawIcon : 'wallet',
    note,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_MOV_TYPES = new Set<MovementType>(['ingreso', 'debito']);
const ALLOWED_PROJ_STATUSES = new Set<ProjectStatus>([
  'planificado',
  'en_progreso',
  'pausado',
  'completado',
]);

function isValidIsoDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function parseMovementInput(raw: unknown): MovementInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const entryDate = typeof obj['entry_date'] === 'string' ? obj['entry_date'].trim() : '';
  const concept = typeof obj['concept'] === 'string' ? obj['concept'].trim() : '';
  const type = typeof obj['type'] === 'string' ? obj['type'] : '';
  const amount = Number(obj['amount']);
  const currency = typeof obj['currency'] === 'string' ? obj['currency'] : '';
  const noteRaw = obj['note'];

  if (!isValidIsoDate(entryDate)) return null;
  if (!concept || concept.length > 120) return null;
  if (!ALLOWED_MOV_TYPES.has(type as MovementType)) return null;
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) return null;
  if (!ALLOWED_CURRENCIES.has(currency as EntryCurrency)) return null;

  let note: string | null = null;
  if (typeof noteRaw === 'string') {
    const trimmed = noteRaw.trim();
    if (trimmed.length > 200) return null;
    note = trimmed || null;
  } else if (noteRaw !== null && noteRaw !== undefined) {
    return null;
  }

  return {
    entryDate,
    concept,
    type: type as MovementType,
    amount,
    currency: currency as EntryCurrency,
    note,
  };
}

function parseProjectInput(raw: unknown): ProjectInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  const budget = Number(obj['budget']);
  const allocated =
    obj['allocated'] === '' || obj['allocated'] === null || obj['allocated'] === undefined
      ? 0
      : Number(obj['allocated']);
  const currency = typeof obj['currency'] === 'string' ? obj['currency'] : '';
  const status = typeof obj['status'] === 'string' ? obj['status'] : 'en_progreso';
  const noteRaw = obj['note'];

  if (!name || name.length > 80) return null;
  if (!Number.isFinite(budget) || budget < 0 || budget > MAX_AMOUNT) return null;
  if (!Number.isFinite(allocated) || allocated < 0 || allocated > MAX_AMOUNT) return null;
  if (!ALLOWED_CURRENCIES.has(currency as EntryCurrency)) return null;
  if (!ALLOWED_PROJ_STATUSES.has(status as ProjectStatus)) return null;

  let note: string | null = null;
  if (typeof noteRaw === 'string') {
    const trimmed = noteRaw.trim();
    if (trimmed.length > 240) return null;
    note = trimmed || null;
  } else if (noteRaw !== null && noteRaw !== undefined) {
    return null;
  }

  return {
    name,
    budget,
    allocated,
    currency: currency as EntryCurrency,
    status: status as ProjectStatus,
    note,
  };
}

function getRpContext(req: Request): { rpId: string; origin: string } | null {
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (!hostHeader) return null;

  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = protoHeader === 'http' ? 'http' : 'https';
  const expectedOrigin = `${proto}://${hostHeader}`;

  let expectedUrl: URL;
  try {
    expectedUrl = new URL(expectedOrigin);
  } catch {
    return null;
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    let providedUrl: URL;
    try {
      providedUrl = new URL(originHeader);
    } catch {
      return null;
    }
    if (providedUrl.host !== expectedUrl.host) {
      return null;
    }
    return { rpId: providedUrl.hostname, origin: providedUrl.origin };
  }

  return { rpId: expectedUrl.hostname, origin: expectedUrl.origin };
}

function parseTransports(raw: string | null): AuthenticatorTransportFuture[] | undefined {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as AuthenticatorTransportFuture[]) : undefined;
  } catch {
    return undefined;
  }
}

/* ---------- WebAuthn (Huella sin registro) ---------- */

app.post('/api/webauthn/register/options', async (req: Request, res: Response) => {
  const rp = getRpContext(req);
  if (!rp) {
    res.status(400).json({ error: 'Origen de solicitud no válido.' });
    return;
  }

  try {
    const tempUserId = crypto.randomBytes(32);
    const options = await generateRegistrationOptions({
      rpName: 'BancoFamily',
      rpID: rp.rpId,
      userName: 'bancofamily',
      userDisplayName: 'BancoFamily',
      userID: new Uint8Array(tempUserId),
      attestationType: 'none',
      timeout: 60000,
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
    });

    const challengeId = crypto.randomBytes(24).toString('base64url');
    await saveWebAuthnChallenge({
      id: challengeId,
      challenge: options.challenge,
      purpose: 'register',
      userId: null,
      rpId: rp.rpId,
      origin: rp.origin,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    });

    res.json({ challengeId, options });
  } catch (error) {
    console.error('Failed to generate WebAuthn registration options:', error);
    res.status(500).json({ error: 'No se pudo preparar el registro de huella.' });
  }
});

app.post('/api/webauthn/register/verify', async (req: Request, res: Response) => {
  const body = req.body as { challengeId?: unknown; response?: unknown };
  if (
    !body ||
    typeof body.challengeId !== 'string' ||
    !body.challengeId ||
    !body.response ||
    typeof body.response !== 'object'
  ) {
    res.status(400).json({ error: 'Datos de huella incompletos.' });
    return;
  }

  try {
    const challenge = await consumeWebAuthnChallenge(body.challengeId, 'register');
    if (!challenge) {
      res.status(400).json({ error: 'La solicitud de huella expiró. Intenta nuevamente.' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: challenge.origin,
      expectedRPID: challenge.rpId,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(401).json({ error: 'No se pudo verificar tu huella.' });
      return;
    }

    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;

    const uid = `passkey:${crypto.randomUUID()}`;
    const user = await createPasskeyUser(uid, 'Panel con huella');
    await createPasskeyCredential({
      userId: user.id,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: credential.transports,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
    });

    const session = createPasskeySessionToken(user.id, user.uid);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      credentialId: credential.id,
      user: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        provider: 'passkey',
      },
    });
  } catch (error) {
    console.error('Failed to verify WebAuthn registration:', error);
    res.status(401).json({ error: 'No se pudo activar la huella. Intenta nuevamente.' });
  }
});

app.post('/api/webauthn/link/options', requireAuth, async (req: AuthRequest, res: Response) => {
  const rp = getRpContext(req);
  if (!rp) {
    res.status(400).json({ error: 'Origen de solicitud no válido.' });
    return;
  }

  try {
    const existing = await getPasskeyCredentialsForUser(req.auth!.userId);
    const options = await generateRegistrationOptions({
      rpName: 'BancoFamily',
      rpID: rp.rpId,
      userName: req.auth!.email || 'bancofamily',
      userDisplayName: req.auth!.displayName || 'BancoFamily',
      userID: new Uint8Array(Buffer.from(req.auth!.uid, 'utf8')),
      attestationType: 'none',
      timeout: 60000,
      excludeCredentials: existing.map((c) => ({
        id: c.credentialId,
        transports: parseTransports(c.transports),
      })),
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
    });

    const challengeId = crypto.randomBytes(24).toString('base64url');
    await saveWebAuthnChallenge({
      id: challengeId,
      challenge: options.challenge,
      purpose: 'link',
      userId: req.auth!.userId,
      rpId: rp.rpId,
      origin: rp.origin,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    });

    res.json({ challengeId, options });
  } catch (error) {
    console.error('Failed to generate WebAuthn link options:', error);
    res.status(500).json({ error: 'No se pudo preparar la vinculación de huella.' });
  }
});

app.post('/api/webauthn/link/verify', requireAuth, async (req: AuthRequest, res: Response) => {
  const body = req.body as { challengeId?: unknown; response?: unknown };
  if (
    !body ||
    typeof body.challengeId !== 'string' ||
    !body.challengeId ||
    !body.response ||
    typeof body.response !== 'object'
  ) {
    res.status(400).json({ error: 'Datos de huella incompletos.' });
    return;
  }

  try {
    const challenge = await consumeWebAuthnChallenge(body.challengeId, 'link');
    if (!challenge || challenge.userId !== req.auth!.userId) {
      res.status(400).json({ error: 'La solicitud de huella expiró. Intenta nuevamente.' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: challenge.origin,
      expectedRPID: challenge.rpId,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(401).json({ error: 'No se pudo verificar tu huella.' });
      return;
    }

    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;

    const existing = await getPasskeyCredentialById(credential.id);
    if (existing) {
      res.status(409).json({ error: 'Esta huella ya está registrada.' });
      return;
    }

    await createPasskeyCredential({
      userId: req.auth!.userId,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: credential.transports,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
    });

    res.status(201).json({ credentialId: credential.id });
  } catch (error) {
    console.error('Failed to verify WebAuthn link:', error);
    res.status(401).json({ error: 'No se pudo vincular tu huella.' });
  }
});

app.post('/api/webauthn/login/options', async (req: Request, res: Response) => {
  const rp = getRpContext(req);
  if (!rp) {
    res.status(400).json({ error: 'Origen de solicitud no válido.' });
    return;
  }

  const rawHint = (req.body as { credentialId?: unknown } | undefined)?.credentialId;
  const allowCredentials: { id: string; transports?: AuthenticatorTransportFuture[] }[] = [];

  try {
    if (typeof rawHint === 'string' && rawHint.length > 0 && rawHint.length <= 512) {
      const stored = await getPasskeyCredentialById(rawHint);
      if (stored) {
        allowCredentials.push({
          id: stored.credentialId,
          transports: parseTransports(stored.transports),
        });
      }
    }

    const options = await generateAuthenticationOptions({
      rpID: rp.rpId,
      userVerification: 'required',
      timeout: 60000,
      allowCredentials: allowCredentials.length ? allowCredentials : undefined,
    });

    const challengeId = crypto.randomBytes(24).toString('base64url');
    await saveWebAuthnChallenge({
      id: challengeId,
      challenge: options.challenge,
      purpose: 'authenticate',
      userId: null,
      rpId: rp.rpId,
      origin: rp.origin,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    });

    res.json({ challengeId, options });
  } catch (error) {
    console.error('Failed to generate WebAuthn login options:', error);
    res.status(500).json({ error: 'No se pudo iniciar la verificación de huella.' });
  }
});

app.post('/api/webauthn/login/verify', async (req: Request, res: Response) => {
  const body = req.body as { challengeId?: unknown; response?: unknown };
  if (
    !body ||
    typeof body.challengeId !== 'string' ||
    !body.challengeId ||
    !body.response ||
    typeof body.response !== 'object'
  ) {
    res.status(400).json({ error: 'Datos de huella incompletos.' });
    return;
  }

  const response = body.response as AuthenticationResponseJSON;
  if (typeof response.id !== 'string' || !response.id) {
    res.status(400).json({ error: 'Credencial de huella inválida.' });
    return;
  }

  try {
    const challenge = await consumeWebAuthnChallenge(body.challengeId, 'authenticate');
    if (!challenge) {
      res.status(400).json({ error: 'La solicitud de huella expiró. Intenta nuevamente.' });
      return;
    }

    const stored = await getPasskeyCredentialById(response.id);
    if (!stored) {
      res.status(401).json({ error: 'Huella no encontrada en este servidor. Actívala primero.' });
      return;
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: challenge.origin,
      expectedRPID: challenge.rpId,
      credential: {
        id: stored.credentialId,
        publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
        counter: stored.counter,
        transports: parseTransports(stored.transports),
      },
      requireUserVerification: true,
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Huella no verificada. Intenta nuevamente.' });
      return;
    }

    await updatePasskeyCounter(stored.id, verification.authenticationInfo.newCounter);
    const user = await getUserById(stored.userId);
    if (!user) {
      res.status(401).json({ error: 'No se encontró la cuenta asociada a esta huella.' });
      return;
    }

    const session = createPasskeySessionToken(user.id, user.uid);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      credentialId: stored.credentialId,
      user: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        provider: user.authProvider,
      },
    });
  } catch (error) {
    console.error('Failed to verify WebAuthn authentication:', error);
    res.status(401).json({ error: 'Huella no verificada. Intenta nuevamente.' });
  }
});

/* ---------- Cloud API (Protected) ---------- */

app.get('/api/me', requireAuth, (req: AuthRequest, res: Response) => {
  res.json({ user: req.auth });
});

app.get('/api/entries', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.auth!.userId;
    const [entries, rates, movements, projects] = await Promise.all([
      getEntriesForUser(userId),
      getSettingsForUser(userId),
      getMovementsForUser(userId),
      getProjectsForUser(userId),
    ]);
    res.json({ entries, rates, movements, projects });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron cargar los datos.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/entries', requireAuth, async (req: AuthRequest, res: Response) => {
  const input = parseEntryInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del registro no válidos.' });
    return;
  }

  try {
    const entry = await createEntryForUser(req.auth!.userId, input);
    res.status(201).json({ entry });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/entries/bulk', requireAuth, async (req: AuthRequest, res: Response) => {
  const rawRows = (req.body as { rows?: unknown } | undefined)?.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0 || rawRows.length > 500) {
    res.status(400).json({ error: 'Respaldo no válido (máximo 500 registros).' });
    return;
  }

  const parsed: EntryInput[] = [];
  for (const row of rawRows) {
    const item = parseEntryInput(row);
    if (item) parsed.push(item);
  }
  if (!parsed.length) {
    res.status(400).json({ error: 'El respaldo no tiene registros válidos.' });
    return;
  }

  try {
    const created = await createEntriesBulkForUser(req.auth!.userId, parsed);
    res.status(201).json({ entries: created });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo restaurar.';
    res.status(500).json({ error: message });
  }
});

app.put('/api/entries/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const entryId = String(req.params['id'] || '');
  if (!UUID_RE.test(entryId)) {
    res.status(400).json({ error: 'Identificador de registro no válido.' });
    return;
  }

  const input = parseEntryInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del registro no válidos.' });
    return;
  }

  try {
    const entry = await updateEntryForUser(req.auth!.userId, entryId, input);
    if (!entry) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    res.json({ entry });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar.';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/entries/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const entryId = String(req.params['id'] || '');
  if (!UUID_RE.test(entryId)) {
    res.status(400).json({ error: 'Identificador de registro no válido.' });
    return;
  }

  try {
    const deleted = await deleteEntryForUser(req.auth!.userId, entryId);
    if (!deleted) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo eliminar.';
    res.status(500).json({ error: message });
  }
});

app.put('/api/rates', requireAuth, async (req: AuthRequest, res: Response) => {
  const body = req.body as { COP?: unknown; USD?: unknown } | undefined;
  const cop = Number(body?.COP);
  const usd = Number(body?.USD);
  if (
    !Number.isFinite(cop) ||
    !Number.isFinite(usd) ||
    cop < 0 ||
    usd < 0 ||
    cop > 1e7 ||
    usd > 1e7
  ) {
    res.status(400).json({ error: 'Tasas de cambio no válidas.' });
    return;
  }

  try {
    const rates = await upsertSettingsForUser(req.auth!.userId, cop, usd);
    res.json({ rates });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron guardar las tasas.';
    res.status(500).json({ error: message });
  }
});

/* ---------- Movements API (Libro de movimientos) ---------- */

app.get('/api/movements', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const movements = await getMovementsForUser(req.auth!.userId);
    res.json({ movements });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron cargar los movimientos.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/movements', requireAuth, async (req: AuthRequest, res: Response) => {
  const input = parseMovementInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del movimiento no válidos.' });
    return;
  }

  try {
    const movement = await createMovementForUser(req.auth!.userId, input);
    res.status(201).json({ movement });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar el movimiento.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/movements/bulk', requireAuth, async (req: AuthRequest, res: Response) => {
  const rawRows = (req.body as { rows?: unknown } | undefined)?.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0 || rawRows.length > 500) {
    res.status(400).json({ error: 'Movimientos no válidos (máximo 500).' });
    return;
  }

  const parsed: MovementInput[] = [];
  for (const row of rawRows) {
    const item = parseMovementInput(row);
    if (item) parsed.push(item);
  }
  if (!parsed.length) {
    res.status(400).json({ error: 'No hay movimientos válidos para restaurar.' });
    return;
  }

  try {
    const created = await createMovementsBulkForUser(req.auth!.userId, parsed);
    res.status(201).json({ movements: created });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron restaurar los movimientos.';
    res.status(500).json({ error: message });
  }
});

app.put('/api/movements/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const movementId = String(req.params['id'] || '');
  if (!UUID_RE.test(movementId)) {
    res.status(400).json({ error: 'Identificador de movimiento no válido.' });
    return;
  }

  const input = parseMovementInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del movimiento no válidos.' });
    return;
  }

  try {
    const movement = await updateMovementForUser(req.auth!.userId, movementId, input);
    if (!movement) {
      res.status(404).json({ error: 'Movimiento no encontrado.' });
      return;
    }
    res.json({ movement });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar el movimiento.';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/movements/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const movementId = String(req.params['id'] || '');
  if (!UUID_RE.test(movementId)) {
    res.status(400).json({ error: 'Identificador de movimiento no válido.' });
    return;
  }

  try {
    const deleted = await deleteMovementForUser(req.auth!.userId, movementId);
    if (!deleted) {
      res.status(404).json({ error: 'Movimiento no encontrado.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo eliminar el movimiento.';
    res.status(500).json({ error: message });
  }
});

/* ---------- Projects API (Proyectos) ---------- */

app.get('/api/projects', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projects = await getProjectsForUser(req.auth!.userId);
    res.json({ projects });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron cargar los proyectos.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/projects', requireAuth, async (req: AuthRequest, res: Response) => {
  const input = parseProjectInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del proyecto no válidos.' });
    return;
  }

  try {
    const project = await createProjectForUser(req.auth!.userId, input);
    res.status(201).json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar el proyecto.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/projects/bulk', requireAuth, async (req: AuthRequest, res: Response) => {
  const rawRows = (req.body as { rows?: unknown } | undefined)?.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0 || rawRows.length > 500) {
    res.status(400).json({ error: 'Proyectos no válidos (máximo 500).' });
    return;
  }

  const parsed: ProjectInput[] = [];
  for (const row of rawRows) {
    const item = parseProjectInput(row);
    if (item) parsed.push(item);
  }
  if (!parsed.length) {
    res.status(400).json({ error: 'No hay proyectos válidos para restaurar.' });
    return;
  }

  try {
    const created = await createProjectsBulkForUser(req.auth!.userId, parsed);
    res.status(201).json({ projects: created });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron restaurar los proyectos.';
    res.status(500).json({ error: message });
  }
});

app.put('/api/projects/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const projectId = String(req.params['id'] || '');
  if (!UUID_RE.test(projectId)) {
    res.status(400).json({ error: 'Identificador de proyecto no válido.' });
    return;
  }

  const input = parseProjectInput(req.body);
  if (!input) {
    res.status(400).json({ error: 'Datos del proyecto no válidos.' });
    return;
  }

  try {
    const project = await updateProjectForUser(req.auth!.userId, projectId, input);
    if (!project) {
      res.status(404).json({ error: 'Proyecto no encontrado.' });
      return;
    }
    res.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar el proyecto.';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/projects/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const projectId = String(req.params['id'] || '');
  if (!UUID_RE.test(projectId)) {
    res.status(400).json({ error: 'Identificador de proyecto no válido.' });
    return;
  }

  try {
    const deleted = await deleteProjectForUser(req.auth!.userId, projectId);
    if (!deleted) {
      res.status(404).json({ error: 'Proyecto no encontrado.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo eliminar el proyecto.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

/* ---------- Static Files (with safe allow/block rules) ---------- */

const BLOCKED_FILES = new Set([
  '/server.ts',
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/tsconfig.json',
  '/metadata.json',
  '/schema.sql',
  '/README.md',
  '/firebase-applet-config.json',
]);

const BLOCKED_PREFIXES = ['/src/', '/drizzle/', '/node_modules/'];

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'Ruta no encontrada.' });
    return;
  }
  let reqPath: string;
  try {
    reqPath = path.posix.normalize(decodeURIComponent(req.path || '/'));
  } catch {
    res.status(400).end();
    return;
  }
  if (
    reqPath.split('/').some((seg) => seg.startsWith('.') && seg.length > 0) ||
    BLOCKED_FILES.has(reqPath) ||
    BLOCKED_PREFIXES.some((prefix) => reqPath.startsWith(prefix))
  ) {
    res.status(404).end();
    return;
  }
  next();
});

app.use(
  express.static(__dirname, {
    index: 'index.html',
    dotfiles: 'ignore',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
      if (
        filePath.endsWith('.html') ||
        filePath.endsWith('.js') ||
        filePath.endsWith('.css')
      ) {
        res.setHeader('Cache-Control', 'no-store');
      }
    },
  })
);

app.listen(PORT, HOST, () => {
  console.log(`BancoFamily server running at http://${HOST}:${PORT}`);
});
