/**
 * NeuroRead Centralized API Client
 * - Manages HttpOnly cookies and credentials
 * - Automatic CSRF token synchronization via X-CSRF-Token header
 * - Single-flight refresh token queueing to prevent concurrent refresh races
 * - Retry queue for 401s
 */

const BASE_URL = '/api/auth/v1';

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, success = false) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve();
    }
  });
  failedQueue = [];
};

function getCookie(name) {
  const value = `; ${document.cookie}`;
  const parts = value.split(`; ${name}=`);
  if (parts.length === 2) return parts.pop().split(';').shift();
  return null;
}

export async function fetchCsrfToken() {
  try {
    const res = await fetch(`${BASE_URL}/csrf`, {
      method: 'GET',
      credentials: 'include',
    });
    if (res.ok) {
      const data = await res.json();
      return data?.csrf_token || getCookie('csrf_token');
    }
  } catch (err) {
    console.warn('Failed to fetch CSRF token:', err);
  }
  return getCookie('csrf_token');
}

export async function apiRequest(endpoint, options = {}, isRetry = false) {
  const url =
    endpoint.startsWith('http') || endpoint.startsWith('/api/')
      ? endpoint
      : `${BASE_URL}${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

        // Attach CSRF token on state-changing auth requests (AI/storage services authenticate via HttpOnly JWT cookie)
  const isAuthEndpoint = url.startsWith(BASE_URL);
  if (isAuthEndpoint && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    let csrfToken = getCookie('csrf_token');
    if (!csrfToken) {
      csrfToken = await fetchCsrfToken();
    }
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
  }

  const fetchOptions = {
    ...options,
    method,
    headers,
    credentials: 'include', // Crucial for HttpOnly cookies
  };

  try {
    const response = await fetch(url, fetchOptions);

    // Handle 403 CSRF_FAILED by refreshing CSRF token and retrying once
    if (response.status === 403 && !isRetry && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const cloned = response.clone();
      try {
        const errData = await cloned.json();
        if (errData?.error?.code === 'CSRF_FAILED') {
          const freshCsrf = await fetchCsrfToken();
          if (freshCsrf) {
            return apiRequest(
              endpoint,
              { ...options, headers: { ...(options.headers || {}), 'X-CSRF-Token': freshCsrf } },
              true
            );
          }
        }
      } catch {
        // ignore JSON parse errors
      }
    }

    // Handle 401 Unauthorized with Automatic Single-Flight Refresh
    if (response.status === 401 && !isRetry && !endpoint.includes('/login') && !endpoint.includes('/register') && !endpoint.includes('/refresh')) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(() => apiRequest(endpoint, options, true));
      }

      isRefreshing = true;

      try {
        const csrfToken = getCookie('csrf_token');
        const refreshHeaders = { 'Content-Type': 'application/json' };
        if (csrfToken) refreshHeaders['X-CSRF-Token'] = csrfToken;

        const refreshRes = await fetch(`${BASE_URL}/refresh`, {
          method: 'POST',
          headers: refreshHeaders,
          credentials: 'include',
        });

        if (refreshRes.ok) {
          processQueue(null, true);
          isRefreshing = false;
          return apiRequest(endpoint, options, true);
        } else {
          processQueue(new Error('Refresh session expired'), false);
          isRefreshing = false;
          window.dispatchEvent(new CustomEvent('neuroread:auth:expired'));
          return response;
        }
      } catch (refreshErr) {
        processQueue(refreshErr, false);
        isRefreshing = false;
        window.dispatchEvent(new CustomEvent('neuroread:auth:expired'));
        return response;
      }
    }

    return response;
  } catch (err) {
    throw err;
  }
}

// ── Auth Service Methods ───────────────────────────────────────────────────
export const authApi = {
  getCsrf: fetchCsrfToken,

  register: async ({ email, password, firstName = '', lastName = '' }) => {
    const res = await apiRequest('/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, first_name: firstName, last_name: lastName }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.detail || 'Registration failed.');
    return data;
  },

  verifyEmail: async ({ email, otp }) => {
    const res = await apiRequest('/verify-email', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.detail || 'Verification failed.');
    return data;
  },

  resendOtp: async ({ email, purpose = 'verification' }) => {
    const res = await apiRequest('/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email, purpose }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.detail || 'Could not resend code.');
    return data;
  },

  login: async ({ email, password }) => {
    const res = await apiRequest('/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.detail || 'Invalid email or password.');
    return data;
  },

  refresh: async () => {
    const res = await apiRequest('/refresh', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Refresh failed');
    return data;
  },

  logout: async () => {
    try {
      await apiRequest('/logout', { method: 'POST' });
    } catch (e) {
      console.warn('Logout API call failed:', e);
    }
  },

  logoutAll: async () => {
    const res = await apiRequest('/logout-all', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Logout all failed');
    return data;
  },

  getMe: async () => {
    const res = await apiRequest('/me', { method: 'GET' });
    if (!res.ok) return null;
    return await res.json();
  },

  getSessions: async () => {
    const res = await apiRequest('/sessions', { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  },

  revokeSession: async (sessionId) => {
    const res = await apiRequest(`/sessions/${sessionId}`, { method: 'DELETE' });
    return await res.json();
  },

  forgotPassword: async (email) => {
    const res = await apiRequest('/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return await res.json();
  },

  verifyResetOtp: async ({ email, otp }) => {
    const res = await apiRequest('/verify-reset-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Invalid reset code');
    return data;
  },

  resetPassword: async ({ resetToken, newPassword }) => {
    const res = await apiRequest('/reset-password', {
      method: 'POST',
      body: JSON.stringify({ reset_token: resetToken, new_password: newPassword }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Password reset failed');
    return data;
  },

  changePassword: async ({ currentPassword, newPassword }) => {
    const res = await apiRequest('/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Could not change password');
    return data;
  },
};

export const adminUsersApi = {
  getStats: async () => {
    const res = await apiRequest('/admin/stats');
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to load user stats');
    return data;
  },

  listUsers: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.role) qs.set('role', params.role);
    if (params.status) qs.set('status', params.status);
    if (params.verified) qs.set('verified', params.verified);
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await apiRequest(`/admin/users${query}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to load users');
    return data;
  },

  getUserDetail: async (userId) => {
    const res = await apiRequest(`/admin/users/${userId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to load user details');
    return data;
  },

  updateUser: async (userId, payload) => {
    const res = await apiRequest(`/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to update user');
    return data;
  },

  revokeAllSessions: async (userId) => {
    const res = await apiRequest(`/admin/users/${userId}/revoke-sessions`, {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to revoke sessions');
    return data;
  },

  revokeSession: async (userId, sessionId) => {
    const res = await apiRequest(`/admin/users/${userId}/sessions/${sessionId}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to revoke session');
    return data;
  },

  deleteUser: async (userId) => {
    const res = await apiRequest(`/admin/users/${userId}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to delete user');
    return data;
  },

  listAuditLogs: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.event_type) qs.set('event_type', params.event_type);
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await apiRequest(`/admin/audit-logs${query}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to load activity logs');
    return data;
  },
};
