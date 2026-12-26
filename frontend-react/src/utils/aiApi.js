/**
 * NeuroReader AI Assistant API Client (/api/ai/* via NGINX).
 */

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

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.detail?.error || data?.error || data;
    const msg =
      typeof detail?.message === 'string'
        ? detail.message
        : typeof data?.detail === 'string'
        ? data.detail
        : 'AI request failed.';
    const err = new Error(msg);
    err.status = res.status;
    err.code = detail?.code;
    throw err;
  }
  return data;
}

export const aiApi = {
  selectedTextAction: (action, { selectedText, documentId, bookId, pageNumber, targetLanguage, question }) =>
    request(`/api/ai/selected-text/${action}`, {
      method: 'POST',
      body: JSON.stringify({
        selected_text: selectedText,
        document_id: documentId || null,
        book_id: bookId || null,
        page_number: pageNumber || 1,
        target_language: targetLanguage || 'English',
        question: question || null,
      }),
    }),

  pageChat: ({ bookId, question, pageNumber, pageText, bookTitle }) =>
    request(`/api/ai/books/${encodeURIComponent(bookId)}/page-chat`, {
      method: 'POST',
      body: JSON.stringify({
        question,
        page_number: pageNumber || 1,
        page_text: pageText || '',
        book_title: bookTitle || 'Book',
      }),
    }),
};
