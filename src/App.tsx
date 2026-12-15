import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AnimatePresence } from 'motion/react';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LoadingScreen } from './components/LoadingScreen';
import { auth } from './lib/firebase';
import { ensureUserProfile } from './lib/firestoreService';
import type { UserProfile } from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [minDelayPassed, setMinDelayPassed] = useState(false);
  const [authSyncError, setAuthSyncError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinDelayPassed(true);
    }, 750);
    return () => window.clearTimeout(timer);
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
      try {
        const syncedProfile = await ensureUserProfile(firebaseUser);
        setProfile(syncedProfile);
        setAuthSyncError(null);
      } catch (err) {
        console.error('Failed to initialize user profile:', err);
        setAuthSyncError('Could not load your account profile. Please try refreshing.');
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  const isLoading = !authReady || !minDelayPassed;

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
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="px-5 py-2.5 rounded-xl bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {!authSyncError && (!user || !profile) && <AuthScreen />}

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
