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
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      let parsedMsg = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed && parsed.error) {
          parsedMsg = `${parsed.operationType?.toUpperCase() || 'DATA'} (${parsed.path || 'workspace'}): ${parsed.error}`;
        }
      } catch {
        // non-JSON error message
      }

      return (
        <div className="min-h-screen max-w-md mx-auto flex flex-col items-center justify-center p-gutter-lg bg-light-surface dark:bg-dark-surface border-x border-light-outline-variant dark:border-dark-outline-variant">
          <div className="w-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-error dark:border-dark-error p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center gap-gutter-sm text-light-error dark:text-dark-error">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                error
              </span>
              <h1 className="font-headline text-headline-md">Workspace Sync Alert</h1>
            </div>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
              {parsedMsg}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="w-full min-h-11 px-gutter-md py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
