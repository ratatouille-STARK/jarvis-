import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Erro inesperado na interface.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#080B12] p-6 text-slate-100">
          <div className="max-w-lg rounded-xl border border-white/[0.08] bg-[#131A29] p-6">
            <h1 className="font-display text-lg font-semibold text-amber-400">
              Ocorreu uma falha na interface do Jarvis
            </h1>
            <p className="mt-2 font-mono text-xs leading-relaxed text-slate-300">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              Recarregar painel
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
