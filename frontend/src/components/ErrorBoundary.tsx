import { Component, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface Props {
  children: ReactNode;
  resetKey?: string;
}

interface State {
  hasError: boolean;
}

/**
 * Route-level safety boundary (NX-DEF-006) ensuring unexpected render faults show an accessible
 * recovery surface rather than a blank viewport.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  override componentDidCatch() {
    // Fault details remain out of user chrome; user gets an immediate safe recovery path.
  }

  override render() {
    if (this.state.hasError) {
      return (
        <section className="vw-section" role="alert">
          <h1 id="page-title" tabIndex={-1}>
            Something unexpected happened
          </h1>
          <p className="vw-note">
            This view could not finish rendering cleanly. Reload the view or return to the overview.
          </p>
          <div className="vw-app-actions">
            <button
              type="button"
              className="vw-button"
              onClick={() => this.setState({ hasError: false })}
            >
              Retry view
            </button>
            <Link
              to="/console"
              className="vw-button vw-button--secondary"
              onClick={() => this.setState({ hasError: false })}
            >
              Back to Overview
            </Link>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
