import { QueryClient } from '@tanstack/react-query';

const CACHE_PREFIX = 'nr_rq_cache_v1:';
const PUBLIC_CACHE_KEYS = new Set(['trending-books', 'most-read-books', 'library-books', 'payments-plans']);
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: CACHE_TTL_MS,
      gcTime: 60 * 60 * 1000, // 60 minutes in memory
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
      retry: 1,
    },
  },
});

// Hydrate public catalog queries from localStorage so revisits & refreshes avoid repeat API calls
if (typeof window !== 'undefined') {
  try {
    const now = Date.now();
    for (const key of PUBLIC_CACHE_KEYS) {
      const raw = window.localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.updatedAt === 'number' && now - parsed.updatedAt < CACHE_TTL_MS) {
        queryClient.setQueryData([key], parsed.data, { updatedAt: parsed.updatedAt });
      } else {
        window.localStorage.removeItem(CACHE_PREFIX + key);
      }
    }
  } catch {
    // Ignore storage quota or JSON errors
  }

  // Persist successful public catalog fetches to localStorage
  queryClient.getQueryCache().subscribe((event) => {
    if (event?.type !== 'updated' || event?.action?.type !== 'success') return;
    const key = Array.isArray(event.query?.queryKey) ? event.query.queryKey[0] : null;
    if (!key || !PUBLIC_CACHE_KEYS.has(key)) return;
    try {
      window.localStorage.setItem(
        CACHE_PREFIX + key,
        JSON.stringify({ updatedAt: Date.now(), data: event.query.state.data })
      );
    } catch {
      // Ignore storage quota errors
    }
  });
}
