/**
 * NeuroReader Cloud Storage & Document Management API Client
 * Communicates with the Django storage service via NGINX (/api/storage/*, /api/files/*).
 */

const STORAGE_BASE = '/api/storage';
const FILES_BASE = '/api/files';

async function request(url, options = {}) {
  const { headers: optHeaders, ...restOptions } = options;
  const res = await fetch(url, {
    credentials: 'include',
    ...restOptions,
    headers: {
      'Content-Type': 'application/json',
      ...(optHeaders || {}),
    },
  });

  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.detail || 'Storage request failed.');
    err.status = res.status;
    err.code = data?.error?.code;
    err.retryAfter = res.headers.get('Retry-After');
    throw err;
  }
  return data;
}

export const storageApi = {
  getQuota: () => request(`${STORAGE_BASE}/quota/`),
  getPlans: () => request(`${STORAGE_BASE}/plans/`),
  getSubscription: () => request(`${STORAGE_BASE}/subscription/`),

  listFiles: ({ search = '', type = 'all', sort = 'recent', page = 1, pageSize = 12, bookmarked = false } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (type && type !== 'all') params.set('type', type);
    if (sort) params.set('sort', sort);
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (bookmarked) params.set('bookmarked', 'true');
    return request(`${FILES_BASE}/?${params.toString()}`);
  },

  getFile: (fileId) => request(`${FILES_BASE}/${fileId}/`),

  updateFile: (fileId, payload) =>
    request(`${FILES_BASE}/${fileId}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteFile: (fileId) =>
    request(`${FILES_BASE}/${fileId}/`, {
      method: 'DELETE',
    }),

  getDownloadUrl: (fileId) => request(`${FILES_BASE}/${fileId}/download/`),
  getReadUrl: (fileId) => request(`${FILES_BASE}/${fileId}/read/`),

  getProgress: (fileId) => request(`${FILES_BASE}/${fileId}/progress/`),
  updateProgress: (fileId, { currentPage, totalPages }) =>
    request(`${FILES_BASE}/${fileId}/progress/`, {
      method: 'PATCH',
      body: JSON.stringify({ current_page: currentPage, total_pages: totalPages }),
    }),

  listBookmarks: (fileId) => request(`${FILES_BASE}/${fileId}/bookmarks/`),
  createBookmark: (fileId, { pageNumber, title = '' }) =>
    request(`${FILES_BASE}/${fileId}/bookmarks/`, {
      method: 'POST',
      body: JSON.stringify({ page_number: pageNumber, title }),
    }),
  deleteBookmark: (fileId, bookmarkId) =>
    request(`${FILES_BASE}/${fileId}/bookmarks/${bookmarkId}/`, {
      method: 'DELETE',
    }),

  initiateUpload: ({ filename, mimeType, fileSizeBytes, idempotencyKey }) =>
    request(`${FILES_BASE}/upload/initiate/`, {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify({
        filename,
        mime_type: mimeType,
        file_size_bytes: fileSizeBytes,
      }),
    }),

  completeUpload: (uploadSessionId) =>
    request(`${FILES_BASE}/upload/complete/`, {
      method: 'POST',
      body: JSON.stringify({ upload_session_id: uploadSessionId }),
    }),

  abortUpload: (uploadSessionId) =>
    request(`${FILES_BASE}/upload/abort/`, {
      method: 'POST',
      body: JSON.stringify({ upload_session_id: uploadSessionId }),
    }),

  /**
   * Direct-to-S3 presigned POST upload with progress callback and cancellation support.
   */
  uploadToS3: ({ upload, file, onProgress, onAbortRef }) =>
    new Promise((resolve, reject) => {
      const formData = new FormData();
      Object.entries(upload.fields || {}).forEach(([k, v]) => formData.append(k, v));
      formData.append('file', file);

      const xhr = new XMLHttpRequest();
      if (onAbortRef) {
        onAbortRef.current = () => xhr.abort();
      }

      xhr.open('POST', upload.url, true);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          reject(new Error(`S3 upload failed with status ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during S3 upload.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(formData);
    }),
};
