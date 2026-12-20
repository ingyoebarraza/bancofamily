import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

declare global {
  interface Window {
    BF_AUTH?: {
      signInWithGoogle: () => Promise<{ uid: string; email: string; displayName: string }>;
      logOut: () => Promise<void>;
      getIdToken: () => Promise<string | null>;
      getCurrentUser: () => Promise<{ uid: string; email: string; displayName: string } | null>;
      onAuthChange: (
        cb: (user: { uid: string; email: string; displayName: string } | null) => void
      ) => () => void;
    };
    BF_AUTH_ERROR?: string;
  }
}

function serializeUser(user: User | null) {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || user.email?.split('@')[0] || '',
  };
}

function initFirebaseAuth(): Auth {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  try {
    return initializeAuth(app, {
      persistence: [
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

try {
  const auth = initFirebaseAuth();
  const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  window.BF_AUTH = {
    async signInWithGoogle() {
      const cred = await signInWithPopup(auth, googleProvider);
      return serializeUser(cred.user)!;
    },
    async logOut() {
      await signOut(auth);
    },
    async getIdToken() {
      await auth.authStateReady();
      if (!auth.currentUser) return null;
      return auth.currentUser.getIdToken();
    },
    async getCurrentUser() {
      await auth.authStateReady();
      return serializeUser(auth.currentUser);
    },
    onAuthChange(cb) {
      return onAuthStateChanged(auth, (user) => cb(serializeUser(user)));
    },
  };
  window.BF_AUTH_ERROR = '';
} catch (error) {
  console.error('Firebase Auth init failed:', error);
  window.BF_AUTH_ERROR =
    error instanceof Error ? error.message : 'No se pudo inicializar Google Sign-In.';
}

window.dispatchEvent(new Event('bf-auth-ready'));
