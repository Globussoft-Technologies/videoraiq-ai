import { Component } from 'react';
import FallbackScreen from './FallbackScreen';

export default class AppErrorBoundary extends Component {
  state = { failed: false, resetKey: this.props.resetKey };
  static getDerivedStateFromProps({ resetKey }, state) {
    return resetKey === state.resetKey ? null : { failed: false, resetKey };
  }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const { children, fallback = <FallbackScreen variant="error" /> } = this.props;
    return this.state.failed ? fallback : children;
  }
}
