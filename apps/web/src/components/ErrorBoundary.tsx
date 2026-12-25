import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error): void {
    console.error('[krikbuzz-web] Unhandled UI error:', error.message);
  }

  public override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <main className="mx-auto max-w-lg px-4 py-16 text-center">
          <div className="broadcast-card p-8">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/10 text-red-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="mt-4 font-display text-xl font-bold text-white">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              An unexpected error occurred in the match centre view.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-semibold text-[#0B0E0C] hover:bg-[#B4F04E]"
            >
              <RefreshCw className="h-4 w-4" />
              Reload Application
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
