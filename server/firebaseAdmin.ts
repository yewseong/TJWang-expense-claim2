import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

export interface FirebaseServerStatus {
  configured: boolean;
  missingVars: string[];
  error: string | null;
}

export function getFirebaseServerStatus(): FirebaseServerStatus {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET?.trim() || '';
  const missingVars: string[] = [];

  if (!projectId) missingVars.push('FIREBASE_PROJECT_ID');
  if (!storageBucket) missingVars.push('FIREBASE_STORAGE_BUCKET');

  if (missingVars.length > 0) {
    return {
      configured: false,
      missingVars,
      error: `Database not configured: set ${missingVars.join(' and ')} in your environment.`,
    };
  }

  return {
    configured: true,
    missingVars: [],
    error: null,
  };
}

function normalizeBucketName(raw: string): string {
  return raw.trim().replace(/^gs:\/\//i, '').replace(/\/+$/, '');
}

let cachedApp: App | null = null;

function ensureAdminApp(): App {
  const status = getFirebaseServerStatus();
  if (!status.configured) {
    throw new Error(status.error || 'Firebase is not configured.');
  }
  if (cachedApp) return cachedApp;

  const projectId = process.env.FIREBASE_PROJECT_ID!.trim();
  const storageBucket = normalizeBucketName(process.env.FIREBASE_STORAGE_BUCKET!);

  if (getApps().length > 0) {
    cachedApp = getApps()[0];
  } else {
    cachedApp = initializeApp({
      projectId,
      storageBucket,
    });
  }
  return cachedApp;
}

export function getAdminFirestore(): Firestore {
  return getFirestore(ensureAdminApp());
}

export function getAdminAuth(): Auth {
  return getAuth(ensureAdminApp());
}

export function getAdminBucket() {
  const app = ensureAdminApp();
  const bucketName = normalizeBucketName(process.env.FIREBASE_STORAGE_BUCKET!);
  return getStorage(app).bucket(bucketName);
}
