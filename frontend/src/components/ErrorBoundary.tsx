import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  fallback: ReactNode
}

interface State {
  hasError: boolean
}

// Found necessary the hard way: SwapCard.tsx pulls in a heavy WASM-backed
// dependency (@ergolabs/ergo-sdk) that was originally imported eagerly at
// the top of TokenDetail.tsx — since App.tsx routes aren't code-split,
// that put it in the app's single initial bundle, so any runtime failure
// in that import chain blanked the *entire* site (every route, not just
// token pages) with no error shown anywhere a user could see. React's
// Suspense (used for the lazy-loading half of that fix, in
// TokenDetail.tsx) only covers the loading state — an error thrown once
// the module *has* loaded still needs an actual error boundary, which
// only a class component can be. Generic and reusable: any future
// experimental/risky component can be wrapped the same way instead of
// being able to take the whole app down with it.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info.componentStack)
  }

  render() {
    if (this.state.hasError) return this.props.fallback
    return this.props.children
  }
}
