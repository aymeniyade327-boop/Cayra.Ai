import { useEffect, useState } from 'react';
import { signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { ArrowRight, BookOpen, Globe2, Loader2, ShieldCheck } from 'lucide-react';
import {
  auth,
  authPersistenceReady,
  googleProvider,
  mapFirebaseAuthError,
} from '../lib/firebase';
import { CayraLogo } from './CayraLogo';

interface AuthScreenProps {
  initialError?: string | null;
}

export function AuthScreen({ initialError = null }: AuthScreenProps) {
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);

  useEffect(() => {
    if (initialError) {
      setErrorMessage(initialError);
    }
  }, [initialError]);

  const handleGoogleSignIn = async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setErrorMessage(null);

    try {
      await authPersistenceReady;
      await signInWithPopup(auth, googleProvider);
      // Auth state listener in App.tsx automatically registers new users & redirects to workspace
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code: unknown }).code)
          : '';

      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      if (
        isTopLevelWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: unknown) {
          setErrorMessage(mapFirebaseAuthError(redirectErr));
          setIsSigningIn(false);
          return;
        }
      }

      setErrorMessage(mapFirebaseAuthError(error));
      setIsSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between">
      {/* Top Bar: Clean 3-zone contract */}
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-slate-100">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <CayraLogo size={32} />
          <span className="text-lg font-bold tracking-tight text-slate-950">
            Cayra<span className="text-blue-600">.Ai</span>
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a href="#capabilities" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
            Capabilities
          </a>
          <a href="#languages" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
            Languages
          </a>
          <a href="#privacy" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
            Privacy
          </a>
        </nav>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isSigningIn}
          className="px-4 py-2 rounded-lg bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSigningIn ? 'Signing in...' : 'Sign In'}
        </button>
      </header>

      {/* Main Hero Split */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        {/* Left Column: Primary Auth Focal Anchor */}
        <div className="lg:col-span-6 space-y-7">
          <div className="space-y-4">
            <p className="text-sm font-semibold text-blue-600 tracking-tight">
              Powered by Google Gemini
            </p>
            <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-950 leading-[1.12] [text-wrap:balance]">
              Deep reasoning across Arabic, English, and French.
            </h1>
            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
              Ask long, complex questions and receive structured, thorough answers. Your conversations stay private and synced across devices.
            </p>
          </div>

          <div className="space-y-3 max-w-sm">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isSigningIn}
              className="w-full flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-neutral-950 text-white text-sm font-semibold hover:bg-neutral-800 active:scale-[0.99] transition-all shadow-sm disabled:opacity-60 cursor-pointer"
            >
              {isSigningIn ? (
                <Loader2 className="w-5 h-5 shrink-0 animate-spin" />
              ) : (
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
              )}
              <span>{isSigningIn ? 'Connecting with Google...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4 ml-auto opacity-80" />
            </button>

            {errorMessage && (
              <p
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
              >
                {errorMessage}
              </p>
            )}

            <p className="text-xs text-slate-500 leading-relaxed">
              New accounts are created automatically on your first sign-in. You stay signed in across page refreshes.
            </p>
          </div>
        </div>

        {/* Right Column: Clean Blue & White Architectural Preview */}
        <div
          id="capabilities"
          className="lg:col-span-6 bg-gradient-to-br from-blue-50 via-white to-blue-50/70 border border-blue-100 rounded-2xl p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-4">
            <div className="border border-blue-100 bg-white rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-medium text-blue-700">English · Technical Analysis</span>
                <span>Long-context ready</span>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                Break down distributed database consistency models, compare trade-offs, and draft clean architecture diagrams.
              </p>
            </div>

            <div className="border border-blue-100 bg-white rounded-xl p-5 space-y-3" dir="rtl">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-medium text-blue-700">العربية · إجابات مفصلة</span>
                <span>دعم كامل للغة العربية</span>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                اطرح أسئلة طويلة ومعقدة واحصل على شروحات واضحة ومنظمة باللغة العربية الفصحى مع أمثلة عملية دقيقة.
              </p>
            </div>

            <div className="border border-blue-100 bg-white rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-medium text-blue-700">Français · Rédaction & Synthèse</span>
                <span>Réponses structurées</span>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                Analysez des documents complets, rédigez des rapports détaillés et structurez vos idées en français naturel.
              </p>
            </div>
          </div>

          <div id="languages" className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-blue-100">
            <div className="flex items-start gap-2.5">
              <Globe2 className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900">Trilingual AI</p>
                <p className="text-xs text-slate-500">Arabic, English, French</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <BookOpen className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900">Long Prompts</p>
                <p className="text-xs text-slate-500">Detailed answers</p>
              </div>
            </div>
            <div id="privacy" className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900">Private History</p>
                <p className="text-xs text-slate-500">Saved per account</p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
        <span>Cayra.Ai</span>
        <span>Private Google-authenticated workspace · Conversations encrypted in transit</span>
      </footer>
    </div>
  );
}
