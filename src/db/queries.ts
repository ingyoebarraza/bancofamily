import { and, asc, eq, lt } from 'drizzle-orm';
import { db } from './index.ts';
import {
  entries,
  passkeyCredentials,
  userSettings,
  users,
  webauthnChallenges,
} from './schema.ts';

export type EntryKind = 'ingreso' | 'gasto' | 'deuda' | 'ahorro' | 'cuenta';
export type EntryCurrency = 'CLP' | 'COP' | 'USD';

export interface EntryInput {
  kind: EntryKind;
  name: string;
  amount: number;
  monthly: number | null;
  currency: EntryCurrency;
  icon: string;
  note: string | null;
}

export interface EntryDTO {
  id: string;
  kind: string;
  name: string;
  amount: number;
  monthly: number | null;
  currency: string;
  icon: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}

function dbError(context: string, error: unknown): Error {
  console.error(`[db] ${context}:`, error);
  return new Error('No se pudo conectar con la base de datos. Intenta nuevamente.', {
    cause: error,
  });
}

function toEntryDTO(row: typeof entries.$inferSelect): EntryDTO {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    amount: Number(row.amount),
    monthly: row.monthly === null ? null : Number(row.monthly),
    currency: row.currency,
    icon: row.icon,
    note: row.note,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export async function getOrCreateFirebaseUser(
  uid: string,
  email: string,
  displayName: string
) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName,
        authProvider: 'firebase',
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    throw dbError('getOrCreateFirebaseUser', error);
  }
}

export async function getUserById(userId: number) {
  try {
    const result = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return result[0] ?? null;
  } catch (error) {
    throw dbError('getUserById', error);
  }
}

export async function createPasskeyUser(uid: string, displayName: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email: '',
        displayName,
        authProvider: 'passkey',
      })
      .returning();
    return result[0];
  } catch (error) {
    throw dbError('createPasskeyUser', error);
  }
}

export async function saveWebAuthnChallenge(input: {
  id: string;
  challenge: string;
  purpose: 'register' | 'authenticate' | 'link';
  userId: number | null;
  rpId: string;
  origin: string;
  expiresAt: Date;
}) {
  try {
    // Opportunistic cleanup of expired challenges
    await db
      .delete(webauthnChallenges)
      .where(lt(webauthnChallenges.expiresAt, new Date()));

    await db.insert(webauthnChallenges).values(input);
  } catch (error) {
    throw dbError('saveWebAuthnChallenge', error);
  }
}

export async function consumeWebAuthnChallenge(
  id: string,
  purpose: 'register' | 'authenticate' | 'link'
) {
  try {
    const deleted = await db
      .delete(webauthnChallenges)
      .where(
        and(
          eq(webauthnChallenges.id, id),
          eq(webauthnChallenges.purpose, purpose)
        )
      )
      .returning();

    const row = deleted[0];
    if (!row || row.expiresAt.getTime() < Date.now()) {
      return null;
    }
    return row;
  } catch (error) {
    throw dbError('consumeWebAuthnChallenge', error);
  }
}

export async function createPasskeyCredential(input: {
  userId: number;
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[] | undefined;
  deviceType: string;
  backedUp: boolean;
}) {
  try {
    const result = await db
      .insert(passkeyCredentials)
      .values({
        userId: input.userId,
        credentialId: input.credentialId,
        publicKey: input.publicKey,
        counter: input.counter,
        transports: input.transports ? JSON.stringify(input.transports) : null,
        deviceType: input.deviceType,
        backedUp: input.backedUp,
        lastUsedAt: new Date(),
      })
      .returning();
    return result[0];
  } catch (error) {
    throw dbError('createPasskeyCredential', error);
  }
}

export async function getPasskeyCredentialById(credentialId: string) {
  try {
    const result = await db
      .select()
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.credentialId, credentialId))
      .limit(1);
    return result[0] ?? null;
  } catch (error) {
    throw dbError('getPasskeyCredentialById', error);
  }
}

export async function getPasskeyCredentialsForUser(userId: number) {
  try {
    return await db
      .select({
        id: passkeyCredentials.id,
        credentialId: passkeyCredentials.credentialId,
        transports: passkeyCredentials.transports,
      })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, userId));
  } catch (error) {
    throw dbError('getPasskeyCredentialsForUser', error);
  }
}

export async function updatePasskeyCounter(id: number, newCounter: number) {
  try {
    await db
      .update(passkeyCredentials)
      .set({
        counter: newCounter,
        lastUsedAt: new Date(),
      })
      .where(eq(passkeyCredentials.id, id));
  } catch (error) {
    throw dbError('updatePasskeyCounter', error);
  }
}

export async function getEntriesForUser(userId: number): Promise<EntryDTO[]> {
  try {
    const rows = await db
      .select()
      .from(entries)
      .where(eq(entries.userId, userId))
      .orderBy(asc(entries.createdAt));
    return rows.map(toEntryDTO);
  } catch (error) {
    throw dbError('getEntriesForUser', error);
  }
}

export async function createEntryForUser(
  userId: number,
  input: EntryInput
): Promise<EntryDTO> {
  try {
    const result = await db
      .insert(entries)
      .values({
        userId,
        kind: input.kind,
        name: input.name,
        amount: input.amount.toFixed(2),
        monthly: input.monthly === null ? null : input.monthly.toFixed(2),
        currency: input.currency,
        icon: input.icon,
        note: input.note,
      })
      .returning();
    return toEntryDTO(result[0]);
  } catch (error) {
    throw dbError('createEntryForUser', error);
  }
}

export async function createEntriesBulkForUser(
  userId: number,
  inputs: EntryInput[]
): Promise<EntryDTO[]> {
  try {
    if (!inputs.length) return [];
    const result = await db
      .insert(entries)
      .values(
        inputs.map((input) => ({
          userId,
          kind: input.kind,
          name: input.name,
          amount: input.amount.toFixed(2),
          monthly: input.monthly === null ? null : input.monthly.toFixed(2),
          currency: input.currency,
          icon: input.icon,
          note: input.note,
        }))
      )
      .returning();
    return result.map(toEntryDTO);
  } catch (error) {
    throw dbError('createEntriesBulkForUser', error);
  }
}

export async function updateEntryForUser(
  userId: number,
  entryId: string,
  input: EntryInput
): Promise<EntryDTO | null> {
  try {
    const result = await db
      .update(entries)
      .set({
        kind: input.kind,
        name: input.name,
        amount: input.amount.toFixed(2),
        monthly: input.monthly === null ? null : input.monthly.toFixed(2),
        currency: input.currency,
        icon: input.icon,
        note: input.note,
        updatedAt: new Date(),
      })
      .where(and(eq(entries.id, entryId), eq(entries.userId, userId)))
      .returning();
    return result[0] ? toEntryDTO(result[0]) : null;
  } catch (error) {
    throw dbError('updateEntryForUser', error);
  }
}

export async function deleteEntryForUser(
  userId: number,
  entryId: string
): Promise<boolean> {
  try {
    const result = await db
      .delete(entries)
      .where(and(eq(entries.id, entryId), eq(entries.userId, userId)))
      .returning({ id: entries.id });
    return result.length > 0;
  } catch (error) {
    throw dbError('deleteEntryForUser', error);
  }
}

export async function getSettingsForUser(userId: number): Promise<{
  COP: number;
  USD: number;
}> {
  try {
    const result = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1);
    if (!result[0]) return { COP: 0.24, USD: 950 };
    return {
      COP: Number(result[0].copRate),
      USD: Number(result[0].usdRate),
    };
  } catch (error) {
    throw dbError('getSettingsForUser', error);
  }
}

export async function upsertSettingsForUser(
  userId: number,
  copRate: number,
  usdRate: number
): Promise<{ COP: number; USD: number }> {
  try {
    const result = await db
      .insert(userSettings)
      .values({
        userId,
        copRate: copRate.toFixed(4),
        usdRate: usdRate.toFixed(4),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: {
          copRate: copRate.toFixed(4),
          usdRate: usdRate.toFixed(4),
          updatedAt: new Date(),
        },
      })
      .returning();
    return {
      COP: Number(result[0].copRate),
      USD: Number(result[0].usdRate),
    };
  } catch (error) {
    throw dbError('upsertSettingsForUser', error);
  }
}
