import { Component, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { PageBar } from "@kos/kit";

interface Props {
  /** The page's name, for its bar. */
  title: string;
  /** Where Back goes: the page's list, or Overview. */
  onBack: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * A page that threw while drawing: the shell, a bar and a way back stay, and
 * the page says so in a line with Retry. Keyed on the route by its parent,
 * so going elsewhere clears it.
 */
export class PageCrash extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`page error in ${this.props.title}:`, error, info);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return <Crashed title={this.props.title} message={this.state.error.message} onBack={this.props.onBack} onRetry={() => this.setState({ error: null })} />;
  }
}

function Crashed({ title, message, onBack, onRetry }: { title: string; message: string; onBack: () => void; onRetry: () => void }): ReactElement {
  return (
    <div className="page-crash">
      <PageBar title={title} back={{ label: "Back", onBack }} />
      <div className="empty" role="alert">
        <strong className="empty-title">This page could not be shown</strong>
        <p className="empty-text page-crash-why">{message}</p>
        <button type="button" className="btn btn--sm" onClick={onRetry}>
          Retry
        </button>
      </div>
    </div>
  );
}
