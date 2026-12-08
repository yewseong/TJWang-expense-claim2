import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

export interface FirebaseServerStatus {
  configured: boolean;
  missingVars: string[];
  error: string | null;
}

export function normalizeStorageBucketName(raw: string | undefined | null): string {
  return String(raw || '')
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/[./]+$/, '')
    .trim();
}

export function getFirebaseServerStatus(): FirebaseServerStatus {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const storageBucket = normalizeStorageBucketName(process.env.FIREBASE_STORAGE_BUCKET);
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

let cachedApp: App | null = null;

function ensureAdminApp(): App {
  const status = getFirebaseServerStatus();
  if (!status.configured) {
    throw new Error(status.error || 'Firebase is not configured.');
  }
  if (cachedApp) return cachedApp;

  const projectId = process.env.FIREBASE_PROJECT_ID!.trim();
  const storageBucket = normalizeStorageBucketName(process.env.FIREBASE_STORAGE_BUCKET);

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
  const bucketName = normalizeStorageBucketName(process.env.FIREBASE_STORAGE_BUCKET);
  return getStorage(app).bucket(bucketName);
}

let cachedServiceAccountEmailPromise: Promise<string | null> | null = null;

/**
 * Resolves the active GCE / Cloud Run runtime service account email from the
 * metadata server (cached in memory). Returns null outside GCP.
 */
export function getRuntimeServiceAccountEmail(): Promise<string | null> {
  if (cachedServiceAccountEmailPromise) {
    return cachedServiceAccountEmailPromise;
  }

  cachedServiceAccountEmailPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    try {
      const res = await fetch(
        'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email',
        {
          headers: { 'Metadata-Flavor': 'Google' },
          signal: controller.signal,
        },
      );
      if (!res.ok) return null;
      const email = (await res.text()).trim();
      return email || null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();

  return cachedServiceAccountEmailPromise;
}
