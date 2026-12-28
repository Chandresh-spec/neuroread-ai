import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './utils/queryClient.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';

const App = lazy(() => import('./App.jsx'));
const AdminPortal = lazy(() => import('./components/AdminPortal.jsx'));

const isAdminRoute =
  window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');

function BootFallback() {
  return (
    <div className="min-h-screen bg-white flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-[#E6E2EE] border-t-[#4B3AE8] animate-spin" />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<BootFallback />}>
          {isAdminRoute ? <AdminPortal /> : <App />}
        </Suspense>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>
);
