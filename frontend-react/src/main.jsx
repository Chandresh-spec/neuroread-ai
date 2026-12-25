import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './utils/queryClient.js';
import './index.css';
import App from './App.jsx';
import AdminPortal from './components/AdminPortal.jsx';

const isAdminRoute = window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {isAdminRoute ? <AdminPortal /> : <App />}
    </QueryClientProvider>
  </StrictMode>
);
