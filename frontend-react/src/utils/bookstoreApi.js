/**
 * NeuroReader Admin Book Management & Public Bookstore API Client
 * Reuses direct-to-S3 presigned POST upload from storageApi.js.
 */
import { storageApi } from './storageApi';
import { authApi } from './apiClient';

function formatApiError(data) {
  if (typeof data?.error?.message === 'string') return data.error.message;
  if (typeof data?.detail === 'string') return data.detail;
  if (data && typeof data === 'object') {
    const firstKey = Object.keys(data)[0];
    if (firstKey) {
      const val = data[firstKey];
      if (Array.isArray(val) && val.length > 0) return `${firstKey}: ${val[0]}`;
      if (typeof val === 'string') return `${firstKey}: ${val}`;
    }
  }
  return 'Bookstore request failed.';
}

async function request(url, options = {}, isRetry = false) {
  const { headers: optHeaders, ...restOptions } = options;
  const res = await fetch(url, {
    credentials: 'include',
    ...restOptions,
    headers: {
      'Content-Type': 'application/json',
      ...(optHeaders || {}),
    },
  });

  if (res.status === 401 && !isRetry) {
    try {
      await authApi.refresh();
      return request(url, options, true);
    } catch {
      window.dispatchEvent(new CustomEvent('neuroread:auth:expired'));
    }
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(formatApiError(data));
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

export const bookstoreApi = {
  // Public Bookstore APIs
  listPublicBooks: ({ search = '', category = 'all', pricing = 'all', sort = 'newest', page, pageSize } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category && category !== 'all') params.set('category', category);
    if (pricing && pricing !== 'all') params.set('pricing', pricing);
    if (sort) params.set('sort', sort);
    if (page !== undefined && page !== null) params.set('page', String(page));
    if (pageSize !== undefined && pageSize !== null) params.set('page_size', String(pageSize));
    return request(`/api/store/books/?${params.toString()}`);
  },
  getTrendingBooks: () => request('/api/store/books/trending/'),
  getFeaturedBooks: () => request('/api/store/books/featured/'),
  getCategories: () => request('/api/store/books/categories/'),
  getPublicBook: (slug) => request(`/api/store/books/${slug}/`),
  accessBook: (slug) => request(`/api/store/books/${slug}/access/`, { method: 'POST' }),
  getReadUrl: (slug) => request(`/api/store/books/${slug}/read/`),
  getComments: (slug) => request(`/api/store/books/${slug}/comments/`),
  postComment: (slug, payload) =>
    request(`/api/store/books/${slug}/comments/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteComment: (slug, commentId) =>
    request(`/api/store/books/${slug}/comments/${commentId}/`, { method: 'DELETE' }),

  // Admin Book Management APIs
  getAdminStats: () => request('/api/admin/books/stats/'),
  listAdminBooks: ({ search = '', status = 'ALL', category = 'all', sort = 'newest', page, pageSize } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status && status !== 'ALL') params.set('status', status);
    if (category && category !== 'all') params.set('category', category);
    if (sort) params.set('sort', sort);
    if (page !== undefined && page !== null) params.set('page', String(page));
    if (pageSize !== undefined && pageSize !== null) params.set('page_size', String(pageSize));
    return request(`/api/admin/books/?${params.toString()}`);
  },
  getAdminBook: (id) => request(`/api/admin/books/${id}/`),
  createBook: (payload) =>
    request('/api/admin/books/', { method: 'POST', body: JSON.stringify(payload) }),
  updateBook: (id, payload) =>
    request(`/api/admin/books/${id}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteBook: (id) => request(`/api/admin/books/${id}/`, { method: 'DELETE' }),
  reviewBook: (id, { status, notes = '' }) =>
    request(`/api/admin/books/${id}/review/`, {
      method: 'POST',
      body: JSON.stringify({ status, notes }),
    }),
  publishBook: (id) => request(`/api/admin/books/${id}/publish/`, { method: 'POST' }),
  unpublishBook: (id) => request(`/api/admin/books/${id}/unpublish/`, { method: 'POST' }),
  rejectBook: (id, reason) =>
    request(`/api/admin/books/${id}/reject/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Direct-to-S3 upload helper reusing storageApi.uploadToS3
  uploadBookAsset: async ({ bookId, kind, file, onProgress }) => {
    const mimeType =
      file.type || (kind === 'pdf' ? 'application/pdf' : 'image/jpeg');
    const init = await request(`/api/admin/books/${bookId}/upload-url/`, {
      method: 'POST',
      body: JSON.stringify({
        kind,
        filename: file.name,
        mime_type: mimeType,
        file_size_bytes: file.size,
      }),
    });
    await storageApi.uploadToS3({ upload: init.upload, file, onProgress });
    return request(`/api/admin/books/${bookId}/confirm-upload/`, {
      method: 'POST',
      body: JSON.stringify({
        kind,
        object_key: init.object_key,
        filename: file.name,
      }),
    });
  },
};
