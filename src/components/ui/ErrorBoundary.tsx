import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Instasorter ErrorBoundary caught:', error, info);
  }

  private handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="min-h-dvh flex items-center justify-center p-6"
        style={{ backgroundColor: 'var(--ios-bg)', color: 'var(--ios-label)' }}
      >
        <div className="ios-grouped max-w-md w-full p-6 text-center space-y-4">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'var(--ios-orange-tint)', color: 'var(--ios-orange)' }}
          >
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="ios-display text-lg font-bold">Something went wrong</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              Your saved library and offline cache are safe. Try reloading this view.
            </p>
            {this.state.errorMessage && (
              <p
                className="text-[11px] font-mono rounded-[10px] p-2.5 mt-2 break-words"
                style={{
                  backgroundColor: 'var(--ios-fill)',
                  color: 'var(--ios-tertiary-label)',
                }}
              >
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="ios-btn-primary px-4 py-2 min-h-[40px] rounded-full text-xs font-semibold flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ios-btn-secondary px-4 py-2 min-h-[40px] rounded-full text-xs font-semibold"
            >
              Reload app
            </button>
          </div>
        </div>
      </div>
    );
  }
}
