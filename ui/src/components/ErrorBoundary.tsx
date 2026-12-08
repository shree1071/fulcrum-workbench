import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Shown as the heading of the fallback panel. */
  label?: string;
}

interface State {
  error: Error | null;
  detail: string;
}

/**
 * Keeps a render or lifecycle error inside one panel instead of letting React
 * unmount the whole tree (which previously left the page completely blank).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, detail: '' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[Fulcrum UI] render error${this.props.label ? ` in ${this.props.label}` : ''}`, error, info);
    this.setState({ detail: `${error?.message ?? String(error)}\n${info?.componentStack ?? ''}` });
  }

  private reset = () => this.setState({ error: null, detail: '' });

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="m-4 rounded-[12px] border border-[#e5484d]/40 bg-[#e5484d]/10 p-4 text-sm">
        <div className="font-medium text-[#f7f8f8]">
          {this.props.label ? `${this.props.label} failed to render` : 'This panel failed to render'}
        </div>
        <p className="mt-1 text-[#d0d6e0]">
          The rest of Fulcrum is still usable. The data below stayed on screen instead of blanking the app.
        </p>
        <pre className="mt-3 max-h-56 overflow-auto rounded-[8px] bg-black/40 p-3 text-[11px] leading-relaxed text-[#8a8f98]">
          {this.state.detail || this.state.error.message}
        </pre>
        <button
          type="button"
          onClick={this.reset}
          className="mt-3 rounded-[8px] border border-[#5e6ad2]/50 bg-[#5e6ad2]/20 px-3 py-1.5 text-xs font-medium text-[#d0d6e0] hover:bg-[#5e6ad2]/30"
        >
          Try again
        </button>
      </div>
    );
  }
}
