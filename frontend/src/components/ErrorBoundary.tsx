import { Component, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface Props {
  children: ReactNode;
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

  override componentDidCatch() {
    // Fault details remain out of user chrome; user gets an immediate safe recovery path.
  }

  override render() {
    if (this.state.hasError) {
      return (
        <section className="nex-section" role="alert">
          <h1 id="page-title">Something unexpected happened</h1>
          <p className="nex-note">
            This view could not finish rendering cleanly. Reload the view or return to the overview.
          </p>
          <div className="nex-app-actions">
            <button
              type="button"
              className="nex-button"
              onClick={() => this.setState({ hasError: false })}
            >
              Retry view
            </button>
            <Link
              to="/"
              className="nex-button nex-button--secondary"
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
