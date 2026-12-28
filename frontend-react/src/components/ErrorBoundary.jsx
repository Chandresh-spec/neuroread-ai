import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    if (import.meta.env.DEV) {
      console.error('UI ErrorBoundary caught:', error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF9FC] px-4">
          <div className="max-w-md w-full bg-white border border-[#E6E2EE] rounded-3xl p-8 text-center shadow-sm space-y-3">
            <h1 className="text-xl font-extrabold text-[#141416]">Something went wrong</h1>
            <p className="text-sm text-[#686472]">
              Please reload the page. Your reading progress, saved books, and highlights are safe.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 px-5 py-2.5 rounded-full bg-[#4B3AE8] hover:bg-[#3C2CD6] text-white text-sm font-bold cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
