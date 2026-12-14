// Error boundary around each route (keyed by area by the shell, so navigating away resets it). Owner: WP0a.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { EmptyState } from '../ds/EmptyState/index.tsx';

interface Props { children: ReactNode; onReset?(): void }
interface State { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[Mix Wiz] view crashed:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <EmptyState
        icon="warn"
        title="This view hit an error"
        body={<code>{error.message}</code>}
        action={{ label: 'Try again', run: () => { this.setState({ error: null }); this.props.onReset?.(); } }}
      />
    );
  }
}
