import { Component } from 'react';
import FallbackScreen from './FallbackScreen';

export default class AppErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <FallbackScreen variant="error" /> : this.props.children;
  }
}
