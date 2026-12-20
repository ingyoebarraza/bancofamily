import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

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

window.dispatchEvent(new Event('bf-auth-ready'));
