import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './utils/queryClient.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';

const App = lazy(() => import('./App.jsx'));
const AdminPortal = lazy(() => import('./components/AdminPortal.jsx'));

const _BLOCKED_ADMIN_SLUGS = new Set(['admin', 'django-admin', 'wp-admin', 'administrator']);
const _adminPortalSlug = (import.meta.env.VITE_ADMIN_PORTAL_PATH || '').replace(/^\/+|\/+$/g, '');
const _adminPortalPrefix = `/${_adminPortalSlug}`;
const isAdminRoute =
  Boolean(_adminPortalSlug) &&
  !_BLOCKED_ADMIN_SLUGS.has(_adminPortalSlug.toLowerCase()) &&
  (window.location.pathname === _adminPortalPrefix ||
    window.location.pathname.startsWith(`${_adminPortalPrefix}/`));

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
