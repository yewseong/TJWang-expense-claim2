import express, { type NextFunction, type Request, type Response } from 'express';
import multer, { MulterError } from 'multer';
import type { Attachment, StoredAttachmentRecord, User } from '../src/types/index.ts';
import { canAccessAdmin, canEditClaim, canViewClaim } from '../src/domain/permissions.ts';
import {
  getFirebaseServerStatus,
  getRuntimeServiceAccountEmail,
  normalizeStorageBucketName,
} from './firebaseAdmin.ts';
import {
  FirestoreAuthAdminService,
  FirestoreRepository,
  FirestoreStorageService,
  makeServerUid,
  StorageServiceError,
  type AuthAdminService,
  type ClaimsRepository,
  type DecodedAuthUser,
  type StorageService,
} from './repository.ts';
import {
  buildTestReceiptPngBuffer,
  getReceiptModelConfig,
  isGeminiApiKeyConfigured,
  parseReceiptBuffer,
  parseReceiptBufferWithMeta,
  type GeminiModelsClient,
} from './receiptParser.ts';
import {
  adminApproveOrRejectSignupServer,
  adminCreateGLAccountServer,
  adminSaveCategoryGLMappingServer,
  adminSaveCompanyServer,
  adminSaveSettingsAndCategoriesServer,
  adminSetCompanyLogoServer,
  adminToggleGLAccountServer,
  adminUpdateUserServer,
  approveClaimStepServer,
  cancelPVAndOptionallyReplaceServer,
  createUserServer,
  deleteUserServer,
  getBootstrapForUser,
  getRemovalPreviewServer,
  getUserAuditHistoryServer,
  getUserByIdForActorServer,
  HttpError,
  previewPurgeDemoDataServer,
  purgeDemoDataServer,
  recordPaymentAndIssuePVServer,
  registerStaffSignup,
  rejectClaimStepServer,
  resendSetupEmailServer,
  restoreUserServer,
  returnClaimStepServer,
  saveOrSubmitClaimServer,
  syncVerifiedUserAndBootstrap,
  updateClaimLineGLServer,
  updateOwnBankDetailsServer,
  verifyBankDetailsServer,
  withdrawClaimServer,
} from './workflow.ts';

export interface RuntimeHealthState {
  databaseReachable: boolean | null;
  lastCredentialError: { message: string; time: string } | null;
  needsStartupSeedRetry: boolean;
}

export function createRuntimeHealthState(): RuntimeHealthState {
  return {
    databaseReachable: null,
    lastCredentialError: null,
    needsStartupSeedRetry: false,
  };
}

export const CREDENTIALS_ERROR_MESSAGE =
  'Google Cloud Application Default Credentials are missing or unauthorized for this project. If you are in the AI Studio preview, test on the deployed Cloud Run URL. On Cloud Run, check the service account has the roles Cloud Datastore User, Storage Object Admin and Firebase Authentication Admin.';

function isGoogleCredentialProblem(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: number | string; status?: number }).code ??
    (err as { status?: number }).status;
  const message = String((err as { message?: unknown })?.message || '');
  return (
    code === 16 ||
    message.includes('UNAUTHENTICATED') ||
    message.includes('Could not load the default credentials') ||
    message.includes('Unable to read the credential file specified by the GOOGLE_APPLICATION_CREDENTIALS') ||
    /the file at .+ does not exist/i.test(message)
  );
}

function isCredentialFailure(err: unknown): boolean {
  const code = (err as { code?: number | string })?.code;
  const message = String((err as { message?: unknown })?.message || '');
  const lowerMsg = message.toLowerCase();
  return (
    isGoogleCredentialProblem(err) ||
    code === 7 ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('Missing or insufficient permissions') ||
    lowerMsg.includes('permission denied')
  );
}

function normalizeEnvBucketName(): string {
  return normalizeStorageBucketName(process.env.FIREBASE_STORAGE_BUCKET) || '(unset)';
}

function formatBucketNotFoundMessage(bucketName: string, projectId: string): string {
  return `Receipt storage bucket "${bucketName}" was not found on project "${projectId}". In Firebase Console open Storage, click Get started if shown, then set FIREBASE_STORAGE_BUCKET to the exact bucket name shown there (new projects use <project-id>.firebasestorage.app) and republish.`;
}

export interface ApiDependencies {
  repo: ClaimsRepository;
  storage: StorageService;
  authAdmin: AuthAdminService;
  getConfigError: () => string | null;
  getBootstrapAdminEmail?: () => string;
  getRuntimeServiceAccount?: () => Promise<string | null>;
  healthState?: RuntimeHealthState;
  geminiClient?: GeminiModelsClient;
}

interface AuthedRequest extends Request {
  authUser?: DecodedAuthUser;
  actor?: User;
}

const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const ALLOWED_LOGO_MIMES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function sanitizeIdSegment(input: string): string {
  return String(input || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function sanitizeFileName(input: string): string {
  const base = String(input || 'file').split(/[/\\]/).pop() || 'file';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createProductionDependencies(): ApiDependencies {
  return {
    repo: new FirestoreRepository(),
    storage: new FirestoreStorageService(),
    authAdmin: new FirestoreAuthAdminService(),
    getConfigError: () => getFirebaseServerStatus().error,
    getBootstrapAdminEmail: () => (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim(),
    getRuntimeServiceAccount: () => getRuntimeServiceAccountEmail(),
    healthState: createRuntimeHealthState(),
  };
}

export async function runStartupSeedCheck(
  deps: ApiDependencies,
  timeoutMs = 15_000,
): Promise<void> {
  const healthState = deps.healthState || createRuntimeHealthState();
  const configError = deps.getConfigError();
  if (configError) {
    console.warn(`[startup] ${configError}`);
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const seeded = await Promise.race([
      deps.repo.ensureReferenceDataSeeded(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Startup Firestore check timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
    healthState.databaseReachable = true;
    healthState.lastCredentialError = null;
    healthState.needsStartupSeedRetry = false;
    if (seeded) {
      console.log('[startup] Seeded initial TJ Wang reference data in Firestore.');
    }
  } catch (err: unknown) {
    const message = (err as Error)?.message || String(err);
    healthState.databaseReachable = false;
    healthState.needsStartupSeedRetry = true;
    if (isCredentialFailure(err)) {
      healthState.lastCredentialError = {
        message: CREDENTIALS_ERROR_MESSAGE,
        time: new Date().toISOString(),
      };
    }
    console.warn(
      '[startup] Warning: unable to check/seed Firestore reference data on startup (will retry once on next Firestore request):',
      message,
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createApiRouter(rawDeps: ApiDependencies): express.Router {
  const router = express.Router();
  const healthState = rawDeps.healthState || createRuntimeHealthState();
  let inFlightSeedPromise: Promise<boolean> | null = null;

  const runEnsureReferenceDataSeededOnce = (target: ClaimsRepository): Promise<boolean> => {
    if (!inFlightSeedPromise) {
      inFlightSeedPromise = Promise.resolve(target.ensureReferenceDataSeeded()).finally(() => {
        inFlightSeedPromise = null;
      });
    }
    return inFlightSeedPromise;
  };

  // Wrap rawDeps.repo dynamically so healthState tracks Firestore reachability/credential errors
  // without breaking test monkey-patching of deps.repo methods.
  const trackedRepo: ClaimsRepository = new Proxy(rawDeps.repo, {
    get(target, prop, receiver) {
      const orig = Reflect.get(target, prop, receiver);
      if (typeof orig !== 'function') return orig;
      return (...args: unknown[]) => {
        try {
          const result =
            prop === 'ensureReferenceDataSeeded'
              ? runEnsureReferenceDataSeededOnce(target)
              : Reflect.apply(orig, target, args);
          if (result && typeof (result as Promise<unknown>).then === 'function') {
            return (result as Promise<unknown>).then(
              (val) => {
                healthState.databaseReachable = true;
                healthState.lastCredentialError = null;
                if (prop === 'ensureReferenceDataSeeded') {
                  healthState.needsStartupSeedRetry = false;
                } else if (healthState.needsStartupSeedRetry) {
                  healthState.needsStartupSeedRetry = false;
                  runEnsureReferenceDataSeededOnce(target).catch((seedErr) => {
                    console.warn(
                      '[startup-retry] Reference data check retry failed:',
                      (seedErr as Error)?.message || seedErr,
                    );
                  });
                }
                return val;
              },
              (err: unknown) => {
                if (!(err instanceof HttpError)) {
                  healthState.databaseReachable = false;
                  if (isCredentialFailure(err)) {
                    healthState.lastCredentialError = {
                      message: CREDENTIALS_ERROR_MESSAGE,
                      time: new Date().toISOString(),
                    };
                  }
                }
                throw err;
              },
            );
          }
          return result;
        } catch (err) {
          if (!(err instanceof HttpError)) {
            healthState.databaseReachable = false;
            if (isCredentialFailure(err)) {
              healthState.lastCredentialError = {
                message: CREDENTIALS_ERROR_MESSAGE,
                time: new Date().toISOString(),
              };
            }
          }
          throw err;
        }
      };
    },
  });
  const deps: ApiDependencies = { ...rawDeps, repo: trackedRepo };
  const activeDeps = deps;

  // Health endpoint always responds even if Firebase is not configured
  router.get('/health', (_req, res) => {
    const configError = deps.getConfigError();
    const error = configError || healthState.lastCredentialError?.message || null;
    res.json({
      status: 'ok',
      firebaseConfigured: !configError,
      databaseReachable: healthState.databaseReachable,
      error,
    });
  });

  // Public runtime Firebase web configuration (always responds, never cached)
  router.get('/public/firebase-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const apiKey = (
      process.env.FIREBASE_WEB_API_KEY ||
      process.env.VITE_FIREBASE_API_KEY ||
      ''
    ).trim();
    const projectId = (
      process.env.FIREBASE_PROJECT_ID ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      ''
    ).trim();
    const authDomain =
      (
        process.env.FIREBASE_AUTH_DOMAIN ||
        process.env.VITE_FIREBASE_AUTH_DOMAIN ||
        ''
      ).trim() || (projectId ? `${projectId}.firebaseapp.com` : '');
    const appId = (
      process.env.FIREBASE_WEB_APP_ID ||
      process.env.VITE_FIREBASE_APP_ID ||
      ''
    ).trim();

    res.json({
      apiKey,
      authDomain,
      projectId,
      appId,
    });
  });

  // Require Firebase configuration for all other API routes
  router.use((_req, res, next) => {
    const configError = deps.getConfigError();
    if (configError) {
      res.status(503).json({
        configured: false,
        error: configError,
      });
      return;
    }
    next();
  });

  const requireAuth = asyncHandler(async (req, res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    try {
      req.authUser = await deps.authAdmin.verifyIdToken(token);
      next();
    } catch {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }
  });

  const requireActiveUser = asyncHandler(async (req, res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    let decoded: DecodedAuthUser;
    try {
      decoded = await deps.authAdmin.verifyIdToken(token);
    } catch {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    req.authUser = decoded;

    if (!decoded.emailVerified) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before accessing the portal.',
      });
      return;
    }

    const bootstrapEmail = deps.getBootstrapAdminEmail
      ? deps.getBootstrapAdminEmail()
      : (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();

    let user = await syncVerifiedUserAndBootstrap(deps.repo, decoded, bootstrapEmail);
    if (!user) {
      res.status(403).json({
        code: 'PROFILE_NOT_FOUND',
        error: 'Account profile not found. Please complete staff sign-up.',
      });
      return;
    }

    if (user.status === 'PENDING_APPROVAL') {
      res.status(403).json({
        code: 'PENDING_APPROVAL',
        error: 'Your account is awaiting Admin approval. You will be able to access the portal once approved.',
      });
      return;
    }

    if (user.status !== 'ACTIVE') {
      res.status(403).json({
        code: 'ACCOUNT_DISABLED',
        error: 'This account is not active. Please contact your Portal Admin.',
      });
      return;
    }

    req.actor = user;
    next();
  });

  // Unauthenticated public reference options needed on Staff Sign-up & Login forms
  router.get(
    '/public/org-options',
    asyncHandler(async (_req, res) => {
      let companies = await deps.repo.getAllCompanies();
      if (companies.length === 0) {
        await deps.repo.ensureReferenceDataSeeded();
        companies = await deps.repo.getAllCompanies();
      }
      const [departments, settings, users] = await Promise.all([
        deps.repo.getAllDepartments(),
        deps.repo.getSettings(),
        deps.repo.getAllUsers(),
      ]);
      const bootstrapEmail = deps.getBootstrapAdminEmail
        ? deps.getBootstrapAdminEmail()
        : (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
      const hasAdmin = users.some((u) => u.status === 'ACTIVE' && u.roles.includes('ADMIN'));
      res.json({
        companies: companies.map((c) => ({
          id: c.id,
          name: c.name,
          pvPrefix: c.pvPrefix,
        })),
        departments: departments.map((d) => ({
          id: d.id,
          companyId: d.companyId,
          name: d.name,
        })),
        allowedEmailDomains: settings.allowedEmailDomains || [],
        hasAdmin,
        bootstrapEmailConfigured: Boolean(bootstrapEmail),
      });
    }),
  );

  // Authenticated profile check (allowed even before email verification / admin approval)
  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = req.authUser!;
      const bootstrapEmail = deps.getBootstrapAdminEmail
        ? deps.getBootstrapAdminEmail()
        : (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
      const user = await syncVerifiedUserAndBootstrap(deps.repo, auth, bootstrapEmail);
      res.json({ auth, user });
    }),
  );

  // Staff sign-up registration (creates PENDING_APPROVAL user document keyed by Firebase Auth UID,
  // or auto-activates the first admin matching BOOTSTRAP_ADMIN_EMAIL once email is verified)
  router.post(
    '/signup',
    requireAuth,
    asyncHandler(async (req, res) => {
      const bootstrapEmail = deps.getBootstrapAdminEmail
        ? deps.getBootstrapAdminEmail()
        : (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
      const user = await registerStaffSignup(
        deps.repo,
        req.authUser!,
        req.body || {},
        bootstrapEmail,
      );
      res.status(201).json({ user });
    }),
  );

  // Role-scoped bootstrap payload
  router.get(
    '/bootstrap',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const snapshot = await getBootstrapForUser(deps.repo, req.actor!);
      res.json(snapshot);
    }),
  );

  // Gemini Flash receipt extraction endpoint
  router.post(
    '/parse-receipt',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const { base64Data, mimeType, categories } = (req.body || {}) as {
        base64Data?: string;
        mimeType?: string;
        categories?: string[];
      };

      if (!base64Data || typeof base64Data !== 'string') {
        throw new HttpError(400, 'Receipt file data is required.');
      }

      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.length === 0) {
        throw new HttpError(400, 'Receipt file data is empty.');
      }
      if (buffer.length > 10 * 1024 * 1024) {
        throw new HttpError(413, 'Receipt file exceeds the 10 MB limit.');
      }

      const data = await parseReceiptBuffer({
        buffer,
        mimeType: mimeType || 'image/jpeg',
        categories,
        client: deps.geminiClient,
      });
      res.json({ data });
    }),
  );

  // Claims CRUD & workflow transitions
  router.post(
    '/claims',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const claim = await saveOrSubmitClaimServer(deps.repo, {
        existingClaimId: body.existingClaimId,
        draftClaimId: body.draftClaimId,
        employee: req.actor!,
        title: String(body.title || ''),
        claimMonth: String(body.claimMonth || ''),
        lines: Array.isArray(body.lines) ? body.lines : [],
        submit: Boolean(body.submit),
      });
      res.json({ claim });
    }),
  );

  router.post(
    '/claims/:id/approve',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const claim = await approveClaimStepServer(
        deps.repo,
        req.params.id,
        req.actor!,
        req.body?.comment,
        req.body?.lineDecisions,
      );
      res.json({ claim });
    }),
  );

  router.post(
    '/claims/:id/return',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const claim = await returnClaimStepServer(
        deps.repo,
        req.params.id,
        req.actor!,
        String(req.body?.comment || ''),
      );
      res.json({ claim });
    }),
  );

  router.post(
    '/claims/:id/reject',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const claim = await rejectClaimStepServer(
        deps.repo,
        req.params.id,
        req.actor!,
        String(req.body?.reason ?? req.body?.comment ?? ''),
      );
      res.json({ claim });
    }),
  );

  router.post(
    '/claims/:id/withdraw',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const claim = await withdrawClaimServer(
        deps.repo,
        req.params.id,
        req.actor!,
        req.body?.reason ?? req.body?.comment,
      );
      res.json({ claim });
    }),
  );

  router.patch(
    '/claims/:id/lines/:lineId/gl',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const claim = await updateClaimLineGLServer(
        deps.repo,
        req.params.id,
        req.params.lineId,
        String(req.body?.glAccountId || ''),
        req.actor!,
      );
      res.json({ claim });
    }),
  );

  // Receipt file upload to Cloud Storage + optional Gemini Flash extraction
  router.post(
    '/claims/:claimId/lines/:lineId/attachments',
    requireActiveUser,
    receiptUpload.single('file'),
    asyncHandler(async (req, res) => {
      const actor = req.actor!;
      const claimId = sanitizeIdSegment(req.params.claimId);
      const lineId = sanitizeIdSegment(req.params.lineId);

      if (!claimId || !lineId) {
        throw new HttpError(400, 'Invalid claim or line identifier.');
      }
      if (!req.file) {
        throw new HttpError(400, 'Receipt file is required.');
      }

      const normalizedMime = (req.file.mimetype || '').toLowerCase();
      if (!ALLOWED_RECEIPT_MIMES.has(normalizedMime)) {
        throw new HttpError(
          400,
          'Unsupported file format. Please upload a JPG, PNG, WebP, or PDF receipt.',
        );
      }

      const existingClaim = await deps.repo.getClaimById(claimId);
      if (existingClaim && !canEditClaim(actor, existingClaim)) {
        throw new HttpError(403, 'You cannot upload receipts to this claim.');
      }

      const attachmentId = makeServerUid('att');
      const safeFileName = sanitizeFileName(req.file.originalname);
      const storagePath = `receipts/${actor.companyId}/${claimId}/${lineId}/${attachmentId}-${safeFileName}`;
      const contentType = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

      await deps.storage.uploadFile(storagePath, req.file.buffer, contentType);

      const now = new Date().toISOString();
      const attachment: Attachment = {
        id: attachmentId,
        fileName: safeFileName,
        mimeType: contentType,
        storagePath,
        sizeBytes: req.file.size,
        uploadedAt: now,
      };

      const record: StoredAttachmentRecord = {
        ...attachment,
        claimId,
        lineId,
        companyId: existingClaim?.companyId || actor.companyId,
        uploadedByUserId: actor.id,
      };

      await deps.repo.runTransaction(async (tx) => {
        tx.setAttachmentRecord(record);
        const latestClaim = await tx.getClaim(claimId);
        if (latestClaim) {
          if (!canEditClaim(actor, latestClaim)) {
            throw new HttpError(403, 'You cannot upload receipts to this claim.');
          }
          const hasLine = latestClaim.lines.some((l) => l.id === lineId);
          if (hasLine) {
            tx.setClaim({
              ...latestClaim,
              lines: latestClaim.lines.map((l) =>
                l.id === lineId
                  ? { ...l, attachments: [...l.attachments, attachment], noReceipt: false }
                  : l,
              ),
              updatedAt: now,
            });
          }
        }
      });

      const parseAi = req.body?.parseAi === 'true' || req.body?.parseAi === true;
      let aiData = null;
      let aiError: string | undefined;

      if (parseAi) {
        try {
          let categories: string[] | undefined;
          if (typeof req.body?.categories === 'string' && req.body.categories.trim()) {
            try {
              const parsedCats = JSON.parse(req.body.categories);
              if (Array.isArray(parsedCats)) categories = parsedCats.map(String);
            } catch {
              // ignore malformed categories list; fallback to repo categories
            }
          }
          if (!categories) {
            const allCats = await deps.repo.getCategories();
            categories = allCats.filter((c) => c.active).map((c) => c.name);
          }
          aiData = await parseReceiptBuffer({
            buffer: req.file.buffer,
            mimeType: contentType,
            categories,
            client: deps.geminiClient,
          });
        } catch (err: unknown) {
          aiError =
            (err as Error)?.message ||
            'Unable to read receipt automatically. You can fill in the expense line manually.';
        }
      }

      res.status(201).json({ attachment, aiData, aiError });
    }),
  );

  router.post(
    '/claims/:claimId/lines/:lineId/attachments/:attachmentId/read',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const actor = req.actor!;
      const claimId = sanitizeIdSegment(req.params.claimId);
      const lineId = sanitizeIdSegment(req.params.lineId);
      const attachmentId = sanitizeIdSegment(req.params.attachmentId);

      const record = await deps.repo.getAttachmentRecord(attachmentId);
      if (!record || record.claimId !== claimId || record.lineId !== lineId) {
        throw new HttpError(404, 'Receipt attachment not found.');
      }

      const existingClaim = await deps.repo.getClaimById(claimId);
      if (existingClaim) {
        if (!canEditClaim(actor, existingClaim)) {
          throw new HttpError(403, 'You cannot re-read receipts for this claim.');
        }
      } else if (record.uploadedByUserId !== actor.id) {
        throw new HttpError(403, 'You are not authorized to re-read this receipt.');
      }

      const file = await deps.storage.downloadFile(record.storagePath);
      if (!file) {
        throw new HttpError(404, 'Stored receipt file could not be found.');
      }

      let categories: string[] | undefined;
      if (req.body?.categories && Array.isArray(req.body.categories)) {
        categories = req.body.categories.map(String);
      }
      if (!categories) {
        const allCats = await deps.repo.getCategories();
        categories = allCats.filter((c) => c.active).map((c) => c.name);
      }

      let aiData = null;
      let aiError: string | undefined;

      try {
        aiData = await parseReceiptBuffer({
          buffer: file.buffer,
          mimeType: file.contentType || record.mimeType,
          categories,
          client: deps.geminiClient,
        });
      } catch (err: unknown) {
        aiError =
          (err as Error)?.message ||
          'Unable to read receipt automatically. You can fill in the expense line manually.';
      }

      res.json({ aiData, aiError });
    }),
  );

  // Authenticated receipt file download
  router.get(
    '/files/:attachmentId',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const actor = req.actor!;
      const attachmentId = sanitizeIdSegment(req.params.attachmentId);
      const record = await deps.repo.getAttachmentRecord(attachmentId);
      if (!record) {
        throw new HttpError(404, 'Receipt file not found.');
      }

      const claim = await deps.repo.getClaimById(record.claimId);
      if (claim) {
        if (!canViewClaim(actor, claim)) {
          throw new HttpError(403, 'You are not authorized to view this receipt.');
        }
      } else if (record.uploadedByUserId !== actor.id) {
        throw new HttpError(403, 'You are not authorized to view this draft receipt.');
      }

      const file = await deps.storage.downloadFile(record.storagePath);
      if (!file) {
        throw new HttpError(404, 'Stored receipt file could not be found.');
      }

      res.setHeader('Content-Type', file.contentType || record.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(file.buffer);
    }),
  );

  // Authenticated company letterhead logo download
  router.get(
    '/companies/:companyId/logo',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const companyId = sanitizeIdSegment(req.params.companyId);
      const companies = await deps.repo.getAllCompanies();
      const company = companies.find((c) => c.id === companyId);
      if (!company) {
        throw new HttpError(404, 'Company not found.');
      }

      const candidatePaths = [
        company.logoStoragePath,
        `logos/${companyId}.png`,
        `logos/${companyId}.jpg`,
        `logos/${companyId}.webp`,
        `logos/${companyId}.svg`,
      ].filter((p): p is string => Boolean(p));

      for (const p of candidatePaths) {
        const file = await deps.storage.downloadFile(p);
        if (file) {
          res.setHeader('Content-Type', file.contentType || 'image/png');
          res.setHeader('Cache-Control', 'private, max-age=300');
          res.send(file.buffer);
          return;
        }
      }

      throw new HttpError(404, 'Company logo not found.');
    }),
  );

  // Payments & Payment Vouchers
  router.post(
    '/payments',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const pv = await recordPaymentAndIssuePVServer(deps.repo, {
        claimIds: Array.isArray(body.claimIds) ? body.claimIds : [],
        paidDate: String(body.paidDate || ''),
        paymentMethod: body.paymentMethod,
        paymentReference: String(body.paymentReference || ''),
        payingBankAccount: String(body.payingBankAccount || ''),
        actor: req.actor!,
        replacesPvId: body.replacesPvId,
      });
      res.status(201).json({ pv });
    }),
  );

  router.post(
    '/pvs/:id/cancel',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const result = await cancelPVAndOptionallyReplaceServer(deps.repo, {
        pvId: req.params.id,
        reason: String(body.reason || ''),
        issueReplacement: Boolean(body.issueReplacement),
        paidDate: body.paidDate,
        paymentMethod: body.paymentMethod,
        paymentReference: body.paymentReference,
        payingBankAccount: body.payingBankAccount,
        actor: req.actor!,
      });
      res.json(result);
    }),
  );

  // Profile bank detail change & CFO Office verification
  router.post(
    '/profile/bank-details',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const user = await updateOwnBankDetailsServer(deps.repo, req.actor!, {
        bankName: String(req.body?.bankName || ''),
        bankAccountHolder: String(req.body?.bankAccountHolder || ''),
        bankAccountNo: String(req.body?.bankAccountNo || ''),
      });
      res.json({ user });
    }),
  );

  router.post(
    '/bank-details/:userId/verify',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const user = await verifyBankDetailsServer(
        deps.repo,
        req.actor!,
        req.params.userId,
        Boolean(req.body?.approve),
      );
      res.json({ user });
    }),
  );

  // User management & scoped user inspection endpoints
  router.get(
    '/users/:id',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const user = await getUserByIdForActorServer(
        deps.repo,
        req.actor!,
        req.params.id,
      );
      res.json({ user });
    }),
  );

  router.get(
    '/users/:id/history',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const logs = await getUserAuditHistoryServer(
        deps.repo,
        req.actor!,
        req.params.id,
      );
      res.json({ logs });
    }),
  );

  // Admin & User Management endpoints
  router.post(
    '/admin/signups/:id',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const hasOverrides =
        body.companyId !== undefined ||
        body.departmentId !== undefined ||
        Array.isArray(body.roles) ||
        body.assignAsDeptHod !== undefined;
      const result = await adminApproveOrRejectSignupServer(
        deps.repo,
        deps.authAdmin,
        req.actor!,
        req.params.id,
        Boolean(body.approve),
        hasOverrides
          ? {
              companyId: typeof body.companyId === 'string' ? body.companyId : undefined,
              departmentId: typeof body.departmentId === 'string' ? body.departmentId : undefined,
              roles: Array.isArray(body.roles) ? body.roles : undefined,
              assignAsDeptHod:
                typeof body.assignAsDeptHod === 'boolean' ? body.assignAsDeptHod : undefined,
            }
          : undefined,
      );
      res.json(result);
    }),
  );

  router.patch(
    '/admin/users/:id',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const result = await adminUpdateUserServer(
        deps.repo,
        deps.authAdmin,
        req.actor!,
        req.params.id,
        {
          companyId: String(body.companyId || ''),
          departmentId: String(body.departmentId || ''),
          roles: Array.isArray(body.roles) ? body.roles : ['EMPLOYEE'],
          status: body.status,
          assignAsDeptHod: Boolean(body.assignAsDeptHod),
        },
      );
      res.json(result);
    }),
  );

  router.post(
    '/users',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const result = await createUserServer(deps.repo, deps.authAdmin, req.actor!, {
        email: String(body.email || ''),
        fullName: String(body.fullName || ''),
        icOrStaffNo: String(body.icOrStaffNo || ''),
        mobile: String(body.mobile || ''),
        companyId: String(body.companyId || ''),
        departmentId: String(body.departmentId || ''),
        roles: Array.isArray(body.roles) ? body.roles : ['EMPLOYEE'],
        bankName: String(body.bankName || ''),
        bankAccountHolder: String(body.bankAccountHolder || ''),
        bankAccountNo: String(body.bankAccountNo || ''),
      });
      res.status(201).json({ ...result, passwordSetupRequired: true });
    }),
  );

  router.get(
    '/users/:id/removal-preview',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const preview = await getRemovalPreviewServer(deps.repo, req.actor!, req.params.id);
      res.json(preview);
    }),
  );

  router.delete(
    '/users/:id',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const result = await deleteUserServer(deps.repo, deps.authAdmin, req.actor!, req.params.id);
      res.json(result);
    }),
  );

  router.post(
    '/users/:id/restore',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const result = await restoreUserServer(deps.repo, deps.authAdmin, req.actor!, req.params.id);
      res.json(result);
    }),
  );

  router.post(
    '/users/:id/resend-setup-email',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const result = await resendSetupEmailServer(deps.repo, req.actor!, req.params.id);
      res.json(result);
    }),
  );

  router.put(
    '/admin/companies/:id',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const company = await adminSaveCompanyServer(
        deps.repo,
        req.actor!,
        req.params.id,
        req.body || {},
      );
      res.json({ company });
    }),
  );

  router.post(
    '/admin/companies/:id/logo',
    requireActiveUser,
    logoUpload.single('file'),
    asyncHandler(async (req, res) => {
      if (!canAccessAdmin(req.actor!)) {
        throw new HttpError(403, 'Administrator access is required.');
      }
      if (!req.file) {
        throw new HttpError(400, 'Logo image file is required.');
      }
      const mime = (req.file.mimetype || '').toLowerCase();
      const ext = ALLOWED_LOGO_MIMES[mime];
      if (!ext) {
        throw new HttpError(400, 'Logo must be a JPG, PNG, WebP, or SVG image.');
      }
      const companyId = sanitizeIdSegment(req.params.id);
      const storagePath = `logos/${companyId}.${ext}`;
      await deps.storage.uploadFile(storagePath, req.file.buffer, mime);
      const logoUrl = `/api/companies/${companyId}/logo?v=${Date.now()}`;
      const company = await adminSetCompanyLogoServer(
        deps.repo,
        req.actor!,
        companyId,
        logoUrl,
        storagePath,
      );
      res.json({ company });
    }),
  );

  router.put(
    '/admin/settings',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const result = await adminSaveSettingsAndCategoriesServer(deps.repo, req.actor!, {
        settings: req.body?.settings || {},
        categories: req.body?.categories || [],
      });
      res.json(result);
    }),
  );

  router.put(
    '/admin/categories',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const currentSettings = await deps.repo.getSettings();
      const result = await adminSaveSettingsAndCategoriesServer(deps.repo, req.actor!, {
        settings: currentSettings,
        categories: Array.isArray(req.body?.categories)
          ? req.body.categories
          : Array.isArray(req.body)
            ? req.body
            : [],
      });
      res.json({ categories: result.categories });
    }),
  );

  // One-off safe demo data purge (preview + confirmed execution)
  router.get(
    '/admin/purge-demo-data',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const preview = await previewPurgeDemoDataServer(deps.repo, deps.storage, req.actor!);
      res.json(preview);
    }),
  );

  router.post(
    '/admin/purge-demo-data',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const result = await purgeDemoDataServer(
        deps.repo,
        deps.storage,
        req.actor!,
        String(req.body?.confirmation || ''),
      );
      res.json(result);
    }),
  );

  // Admin-only system diagnostics (never exposed publicly)
  router.get(
    '/admin/diagnostics',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      if (!canAccessAdmin(req.actor!)) {
        throw new HttpError(403, 'Admin access required.');
      }

      const bootstrapEmail = deps.getBootstrapAdminEmail
        ? deps.getBootstrapAdminEmail()
        : (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
      const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '(unset)';
      const envBucketName = normalizeEnvBucketName();

      const checkStorage = async (): Promise<{ reachable: boolean; error?: string }> => {
        try {
          if (typeof deps.storage.bucketExists === 'function') {
            const exists = await deps.storage.bucketExists();
            if (!exists) {
              return {
                reachable: false,
                error: formatBucketNotFoundMessage(envBucketName, projectId),
              };
            }
          }
          await deps.storage.listFiles('', 1);
          return { reachable: true };
        } catch (err: unknown) {
          const bucketName =
            err instanceof StorageServiceError && err.bucket ? err.bucket : envBucketName;
          const message = String((err as { message?: unknown })?.message || '');
          const lowerMsg = message.toLowerCase();
          const rawCode = (err as { code?: number | string })?.code;
          const numericStatus =
            err instanceof StorageServiceError
              ? err.status
              : typeof (err as { status?: unknown })?.status === 'number'
                ? (err as { status: number }).status
                : typeof rawCode === 'number'
                  ? rawCode
                  : undefined;

          if (isGoogleCredentialProblem(err)) {
            return { reachable: false, error: CREDENTIALS_ERROR_MESSAGE };
          }
          if (
            numericStatus === 404 ||
            lowerMsg.includes('the specified bucket does not exist') ||
            lowerMsg.includes('bucket does not exist')
          ) {
            return {
              reachable: false,
              error: formatBucketNotFoundMessage(bucketName, projectId),
            };
          }
          if (
            numericStatus === 403 ||
            rawCode === 7 ||
            message.includes('PERMISSION_DENIED') ||
            lowerMsg.includes('permission denied') ||
            lowerMsg.includes('does not have storage.objects') ||
            lowerMsg.includes('does not have')
          ) {
            const saEmail = deps.getRuntimeServiceAccount
              ? await deps.getRuntimeServiceAccount().catch(() => null)
              : null;
            const saLabel = saEmail
              ? `service account "${saEmail}"`
              : 'the runtime service account';
            return {
              reachable: false,
              error: `Cloud Storage permission denied on bucket "${bucketName}" (project "${projectId}") for ${saLabel}. Verify that ${saLabel} has roles/storage.objectAdmin on "${projectId}".`,
            };
          }
          return {
            reachable: false,
            error: `Receipt storage error on bucket "${bucketName}": ${message || 'Unknown error'}`,
          };
        }
      };

      const checkAuthAdmin = async (): Promise<boolean> => {
        try {
          if (typeof deps.authAdmin.getUser === 'function') {
            await deps.authAdmin.getUser('probe-uid').catch(() => {});
          }
          return true;
        } catch {
          return true;
        }
      };

      const [serviceAccountEmail, firestoreReachable, storageCheck, authAdminReachable] = await Promise.all([
        deps.getRuntimeServiceAccount
          ? deps.getRuntimeServiceAccount().catch(() => null)
          : Promise.resolve(null),
        deps.repo
          .getSettings()
          .then(() => true)
          .catch(() => false),
        checkStorage(),
        checkAuthAdmin(),
      ]);

      const { primaryModel, fallbackModel } = getReceiptModelConfig();

      res.json({
        serviceAccountEmail,
        firebaseConfigured: !deps.getConfigError(),
        firestoreReachable,
        storageReachable: storageCheck.reachable,
        ...(storageCheck.error ? { storageError: storageCheck.error } : {}),
        bootstrapEmailConfigured: Boolean(bootstrapEmail),
        firebaseLoginManagementReachable: authAdminReachable,
        receiptAi: {
          apiKeyConfigured: isGeminiApiKeyConfigured(),
          primaryModel,
          fallbackModel,
        },
      });
    }),
  );

  router.post(
    '/admin/test-receipt-ai',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      if (!canAccessAdmin(req.actor!)) {
        throw new HttpError(403, 'Admin access required.');
      }

      try {
        const result = await parseReceiptBufferWithMeta({
          buffer: buildTestReceiptPngBuffer(),
          mimeType: 'image/png',
          client: deps.geminiClient,
        });
        res.json({
          ok: true,
          modelUsed: result.modelUsed,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Unable to reach Receipt AI.';
        res.json({
          ok: false,
          error: message,
        });
      }
    }),
  );

  // GL accounts & mappings (CFO Office)
  router.post(
    '/admin/gl-accounts',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const account = await adminCreateGLAccountServer(deps.repo, req.actor!, {
        companyId: String(req.body?.companyId || ''),
        code: String(req.body?.code || ''),
        name: String(req.body?.name || ''),
      });
      res.status(201).json({ account });
    }),
  );

  router.patch(
    '/admin/gl-accounts/:id/toggle',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const account = await adminToggleGLAccountServer(deps.repo, req.actor!, req.params.id);
      res.json({ account });
    }),
  );

  router.put(
    '/admin/category-gl-mappings',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const mapping = await adminSaveCategoryGLMappingServer(deps.repo, req.actor!, {
        companyId: String(req.body?.companyId || ''),
        categoryId: String(req.body?.categoryId || ''),
        glAccountId: String(req.body?.glAccountId || ''),
      });
      res.json({ mapping });
    }),
  );

  // Notifications
  router.post(
    '/notifications/:id/read',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const actor = req.actor!;
      await deps.repo.runTransaction(async (tx) => {
        const notif = await tx.getNotification(req.params.id);
        if (!notif) throw new HttpError(404, 'Notification not found.');
        if (notif.userId !== actor.id) {
          throw new HttpError(403, 'Cannot mark another user’s notification as read.');
        }
        tx.setNotification({ ...notif, read: true });
      });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/notifications/read-all',
    requireActiveUser,
    asyncHandler(async (req, res) => {
      const actor = req.actor!;
      await deps.repo.runTransaction(async (tx) => {
        const list = await tx.getNotificationsForUser(actor.id);
        for (const n of list) {
          if (!n.read) {
            tx.setNotification({ ...n, read: true });
          }
        }
      });
      res.json({ ok: true });
    }),
  );

  // Central API error handler
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed size.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const rawCode = (err as { code?: number | string })?.code;
    const numericStatus =
      err instanceof StorageServiceError
        ? err.status
        : typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : typeof rawCode === 'number'
            ? rawCode
            : typeof rawCode === 'string' && /^\d{3}$/.test(rawCode.trim())
              ? Number(rawCode.trim())
              : undefined;
    const message = String((err as { message?: unknown })?.message || '');
    const lowerMsg = message.toLowerCase();
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '(unset)';
    const bucketName =
      err instanceof StorageServiceError && err.bucket
        ? err.bucket
        : normalizeEnvBucketName();

    const isIdentityToolkit =
      String(rawCode || '').startsWith('auth/') ||
      lowerMsg.includes('identitytoolkit') ||
      lowerMsg.includes('identity toolkit');
    const isBucketMissingMsg =
      lowerMsg.includes('the specified bucket does not exist') ||
      lowerMsg.includes('bucket does not exist');
    const isStorage =
      err instanceof StorageServiceError ||
      isBucketMissingMsg ||
      lowerMsg.includes('storage.googleapis.com') ||
      lowerMsg.includes('storage.objects.') ||
      (bucketName !== '(unset)' && message.includes(bucketName));

    const isServiceDisabled =
      !isStorage &&
      (message.includes('API has not been used') ||
        message.includes('it is disabled') ||
        message.includes('SERVICE_DISABLED'));
    const isStoragePermission =
      isStorage &&
      (numericStatus === 403 ||
        rawCode === 7 ||
        message.includes('PERMISSION_DENIED') ||
        message.includes('Missing or insufficient permissions') ||
        lowerMsg.includes('permission denied') ||
        lowerMsg.includes('does not have storage.objects') ||
        lowerMsg.includes('does not have'));
    const isStorageBucketMissing =
      isStorage && (numericStatus === 404 || isBucketMissingMsg);
    const isPermissionDenied =
      !isStorage &&
      (rawCode === 7 ||
        rawCode === 403 ||
        message.includes('PERMISSION_DENIED') ||
        message.includes('Missing or insufficient permissions') ||
        lowerMsg.includes('permission denied'));
    const isNotFound =
      !isStorage &&
      (rawCode === 5 ||
        message.includes('NOT_FOUND') ||
        message.includes('The database (default) does not exist'));

    if (isGoogleCredentialProblem(err)) {
      if (isStorage) {
        console.error('[api] cloud storage error:', {
          bucket: bucketName,
          status: numericStatus ?? rawCode ?? null,
          message,
        });
      }
      healthState.databaseReachable = false;
      healthState.lastCredentialError = {
        message: CREDENTIALS_ERROR_MESSAGE,
        time: new Date().toISOString(),
      };
      console.error('[api] google cloud auth error:', message);
      res.status(503).json({
        error: CREDENTIALS_ERROR_MESSAGE,
      });
      return;
    }

    if (isStorage) {
      console.error('[api] cloud storage error:', {
        bucket: bucketName,
        status: numericStatus ?? rawCode ?? null,
        message,
      });

      if (isStorageBucketMissing) {
        res.status(503).json({
          error: formatBucketNotFoundMessage(bucketName, projectId),
        });
        return;
      }

      if (isStoragePermission) {
        healthState.databaseReachable = false;
        healthState.lastCredentialError = {
          message: CREDENTIALS_ERROR_MESSAGE,
          time: new Date().toISOString(),
        };
        Promise.resolve(
          activeDeps.getRuntimeServiceAccount ? activeDeps.getRuntimeServiceAccount() : null,
        )
          .catch(() => null)
          .then((saEmail) => {
            if (res.headersSent) return;
            const saLabel = saEmail ? `service account "${saEmail}"` : 'the runtime service account';
            res.status(503).json({
              error: `Cloud Storage permission denied on bucket "${bucketName}" (project "${projectId}") for ${saLabel}. Verify that ${saLabel} has roles/storage.objectAdmin on "${projectId}".`,
            });
          });
        return;
      }

      res.status(503).json({
        error: `Receipt storage error on bucket "${bucketName}": ${message}`,
      });
      return;
    }

    if (isServiceDisabled || isPermissionDenied) {
      if (isPermissionDenied) {
        healthState.databaseReachable = false;
        healthState.lastCredentialError = {
          message: CREDENTIALS_ERROR_MESSAGE,
          time: new Date().toISOString(),
        };
      }
      Promise.resolve(activeDeps.getRuntimeServiceAccount ? activeDeps.getRuntimeServiceAccount() : null)
        .catch(() => null)
        .then((saEmail) => {
          if (res.headersSent) return;
          const saLabel = saEmail ? `service account "${saEmail}"` : 'the runtime service account';

          if (isIdentityToolkit) {
            console.error('[api] firebase auth admin error:', message);
            res.status(503).json({
              error: `Firebase Auth Admin (Identity Toolkit API) failed for ${saLabel} on project "${projectId}". Verify Identity Toolkit API is enabled and ${saLabel} has roles/firebaseauth.admin.`,
            });
            return;
          }

          if (isServiceDisabled) {
            console.error('[api] firestore api disabled error:', message);
            res.status(503).json({
              error: `Cloud Firestore API is disabled on project "${projectId}". Enable Firestore in Firebase Console or Google Cloud Console.`,
            });
            return;
          }

          console.error('[api] firestore permission error:', message);
          res.status(503).json({
            error: `Firestore permission denied on project "${projectId}" for ${saLabel}. Verify that ${saLabel} has roles/datastore.user on "${projectId}".`,
          });
        });
      return;
    }

    if (isNotFound) {
      console.error('[api] firestore not found error:', message);
      res.status(503).json({
        error: `Firestore database not found on project "${projectId}". Create a Native mode Firestore database in Firebase Console.`,
      });
      return;
    }

    console.error('[api] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  });

  return router;
}

export function createServerApp(options?: { deps?: ApiDependencies }): express.Express {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  const deps = options?.deps || createProductionDependencies();
  app.use('/api', createApiRouter(deps));
  return app;
}
