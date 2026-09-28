import { Component } from 'react';
import PageLoadError from './PageLoadError.jsx';
import { consumeSafeReload, isChunkLoadError } from './chunkRecovery.js';

export default class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, retries: 0 };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (isChunkLoadError(error) && consumeSafeReload(window.location.pathname)) {
      window.location.reload();
    }
  }

  componentDidUpdate(prevProps) {
    if (this.props.resetKey !== prevProps.resetKey && this.state.error) {
      this.setState({ error: null, retries: 0 });
    }
  }

  retry = () => {
    this.setState((state) => ({ error: null, retries: state.retries + 1 }));
  };

  render() {
    if (this.state.error) {
      return (
        <PageLoadError
          message={this.state.error?.message}
          onRetry={isChunkLoadError(this.state.error) ? null : this.retry}
          onReload={() => window.location.reload()}
        />
      );
    }
    return this.props.children;
  }
}
