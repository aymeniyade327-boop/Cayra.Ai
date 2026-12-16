import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

function readEnv(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const resolvedFirebaseConfig: FirebaseOptions = {
  apiKey: readEnv(import.meta.env.VITE_FIREBASE_API_KEY) || appletConfig.apiKey,
  authDomain: readEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) || appletConfig.authDomain,
  projectId: readEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID) || appletConfig.projectId,
  storageBucket:
    readEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) || appletConfig.storageBucket,
  messagingSenderId:
    readEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) || appletConfig.messagingSenderId,
  appId: readEnv(import.meta.env.VITE_FIREBASE_APP_ID) || appletConfig.appId,
  ...(readEnv(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID) || appletConfig.measurementId
    ? {
        measurementId:
          readEnv(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID) || appletConfig.measurementId,
      }
    : {}),
};

const resolvedDatabaseId =
  readEnv(import.meta.env.VITE_FIREBASE_DATABASE_ID) || appletConfig.firestoreDatabaseId;

export const firebaseProjectId = resolvedFirebaseConfig.projectId || appletConfig.projectId;

// Prevent duplicate Firebase app initialization across Vite reloads or imports
export const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
export const db = resolvedDatabaseId
  ? getFirestore(app, resolvedDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

// Keep users logged in across page refreshes
export const authPersistenceReady: Promise<void> = setPersistence(
  auth,
  browserLocalPersistence,
).catch((err) => {
  console.error('Failed to configure Firebase auth persistence:', err);
});

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('email');
googleProvider.addScope('profile');
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in window was closed before completing. Click Continue with Google to try again.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Please allow pop-ups for this site and try again.';
    case 'auth/unauthorized-domain':
      return `Google Sign-In is not yet authorized for "${hostname}". Add "${hostname}" under Firebase Authentication > Settings > Authorized domains (project: ${firebaseProjectId}).`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is currently disabled in Firebase Authentication settings.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In. Check your internet connection and try again.';
    case 'auth/invalid-api-key':
      return 'Firebase API key is invalid or missing. Check your Firebase configuration.';
    case 'auth/internal-error':
      return 'Google authentication encountered a temporary error. Please refresh and try again.';
    default: {
      const msg = error instanceof Error ? error.message : '';
      return code
        ? `Unable to sign in with Google (${code}). Please try again.`
        : msg || 'Unable to complete Google sign-in right now. Please try again.';
    }
  }
}

// Startup connection check
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
    }
  }
}

void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
