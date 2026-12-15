import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { CayraLogo } from './CayraLogo';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Cayra.Ai Boundary Error:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-white flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-slate-200 rounded-2xl p-8 bg-white shadow-sm text-center">
            <div className="flex justify-center mb-5">
              <CayraLogo size={48} />
            </div>
            <h1 className="text-xl font-semibold text-slate-900 mb-2">
              Something interrupted Cayra.Ai
            </h1>
            <p className="text-sm text-slate-600 mb-6 leading-relaxed">
              We ran into an unexpected issue while syncing your workspace. Reloading usually restores everything immediately.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-950 text-white text-sm font-medium hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Cayra.Ai
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
