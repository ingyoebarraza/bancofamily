import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifyPasskeySessionToken } from '../lib/session.ts';
import { getOrCreateFirebaseUser, getUserById } from '../db/queries.ts';

export interface AuthContext {
  userId: number;
  uid: string;
  email: string;
  displayName: string;
  provider: 'firebase' | 'passkey';
}

export interface AuthRequest extends Request {
  auth?: AuthContext;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No autorizado: falta credencial.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'No autorizado: credencial vacía.' });
    return;
  }

  // 1. Check signed passkey session token issued after cryptographic WebAuthn verification
  if (token.startsWith('bf1.')) {
    const payload = verifyPasskeySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Sesión con huella expirada o no válida.' });
      return;
    }
    try {
      const user = await getUserById(payload.userId);
      if (!user || user.uid !== payload.uid) {
        res.status(401).json({ error: 'Sesión no válida.' });
        return;
      }
      req.auth = {
        userId: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        provider: 'passkey',
      };
      next();
      return;
    } catch {
      res.status(500).json({ error: 'No se pudo verificar la sesión.' });
      return;
    }
  }

  // 2. Verify Firebase ID token cryptographically against Google's public certs
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email ?? '';
    const displayName =
      typeof decoded.name === 'string' ? decoded.name : email.split('@')[0] || '';
    const user = await getOrCreateFirebaseUser(decoded.uid, email, displayName);
    req.auth = {
      userId: user.id,
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      provider: 'firebase',
    };
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'No autorizado: sesión inválida.' });
  }
};
