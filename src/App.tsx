import { useEffect, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AnimatePresence } from 'motion/react';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LoadingScreen } from './components/LoadingScreen';
import { auth, authPersistenceReady, mapFirebaseAuthError } from './lib/firebase';
import { ensureUserProfile } from './lib/firestoreService';
import type { UserProfile } from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [redirectChecked, setRedirectChecked] = useState(false);
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [minDelayPassed, setMinDelayPassed] = useState(false);
  const [authSyncError, setAuthSyncError] = useState<string | null>(null);

  // Keep canonical root URL ("/") clean if navigated via legacy /app or /login paths
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinDelayPassed(true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void authPersistenceReady
      .then(() => getRedirectResult(auth))
      .catch((err) => {
        if (!active) return;
        console.error('Google redirect sign-in failed:', err);
        setRedirectError(mapFirebaseAuthError(err));
      })
      .finally(() => {
        if (active) {
          setRedirectChecked(true);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setAuthSyncError(null);
        setAuthReady(true);
        return;
      }

      setUser(firebaseUser);
      setRedirectError(null);
      try {
        const syncedProfile = await ensureUserProfile(firebaseUser);
        setProfile(syncedProfile);
        setAuthSyncError(null);
      } catch (err) {
        console.error('Failed to initialize user profile:', err);
        setAuthSyncError('Could not load your account profile. Please try again or sign out.');
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  const isLoading = !authReady || !redirectChecked || !minDelayPassed;

  return (
    <>
      <AnimatePresence mode="wait">
        {isLoading && <LoadingScreen key="cayra-loader" />}
      </AnimatePresence>

      {!isLoading && (
        <>
          {authSyncError && (
            <div className="min-h-screen bg-white flex items-center justify-center p-6">
              <div className="max-w-md w-full border border-red-200 bg-red-50 rounded-2xl p-6 text-center space-y-4">
                <p className="text-sm text-red-800">{authSyncError}</p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="px-5 py-2.5 rounded-xl bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 cursor-pointer"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOut(auth)}
                    className="px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            </div>
          )}

          {!authSyncError && (!user || !profile) && (
            <AuthScreen initialError={redirectError} />
          )}

          {!authSyncError && user && profile && (
            <ChatWorkspace
              user={user}
              profile={profile}
            />
          )}
        </>
      )}
    </>
  );
}
