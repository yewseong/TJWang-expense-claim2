import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';

const firebaseWebConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || '').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || '').trim(),
};

export function getMissingClientFirebaseVars(): string[] {
  const missing: string[] = [];
  if (!firebaseWebConfig.apiKey) missing.push('VITE_FIREBASE_API_KEY');
  if (!firebaseWebConfig.authDomain) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!firebaseWebConfig.projectId) missing.push('VITE_FIREBASE_PROJECT_ID');
  if (!firebaseWebConfig.appId) missing.push('VITE_FIREBASE_APP_ID');
  return missing;
}

export function isFirebaseClientConfigured(): boolean {
  return getMissingClientFirebaseVars().length === 0;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function getFirebaseAuth(): Auth {
  if (!isFirebaseClientConfigured()) {
    throw new Error(
      `Firebase Web Auth is not configured. Set ${getMissingClientFirebaseVars().join(', ')}.`,
    );
  }
  if (cachedAuth) return cachedAuth;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseWebConfig);
  }
  cachedAuth = getAuth(cachedApp);
  return cachedAuth;
}

export function subscribeAuthState(
  callback: (user: FirebaseUser | null) => void,
): () => void {
  if (!isFirebaseClientConfigured()) {
    callback(null);
    return () => {};
  }
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, callback);
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!isFirebaseClientConfigured()) return null;
  const auth = getFirebaseAuth();
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export async function signInWithEmail(email: string, password: string): Promise<FirebaseUser> {
  const auth = getFirebaseAuth();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function signUpWithEmail(email: string, password: string): Promise<FirebaseUser> {
  const auth = getFirebaseAuth();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await sendEmailVerification(cred.user);
  return cred.user;
}

export async function resendVerificationEmail(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth.currentUser) {
    throw new Error('Please sign in first to resend the verification email.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadAuthUser(): Promise<FirebaseUser | null> {
  const auth = getFirebaseAuth();
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  return auth.currentUser;
}

export async function sendResetEmail(email: string): Promise<void> {
  const auth = getFirebaseAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutClient(): Promise<void> {
  if (!isFirebaseClientConfigured()) return;
  const auth = getFirebaseAuth();
  await signOut(auth);
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials.';
    case 'auth/email-already-in-use':
      return 'An account with this email address is already registered.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid work email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact your Portal Admin.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Authentication. Enable it in Firebase Console → Authentication → Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This website domain is not listed under Authorized domains in Firebase Console → Authentication → Settings.';
    case 'auth/network-request-failed':
      return 'Network error contacting authentication service. Check your connection and try again.';
    default:
      return (err as Error)?.message || 'Authentication failed. Please try again.';
  }
}
