import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { libraryGenres } from '../data/libraryBooksData';
import { bookstoreApi } from '../utils/bookstoreApi';
import { paymentsApi, loadRazorpayScript } from '../utils/paymentsApi';
import { matchesBookSearch } from '../utils/bookSearch';

const ITEMS_PER_PAGE = 10;

const CARD_BACKDROPS = [
  'bg-[#F5F3FA]',
  'bg-[#EFF4FA]',
  'bg-[#FAF4EC]',
  'bg-[#F1F6F1]',
  'bg-[#F7F1F6]',
];

const SORT_OPTIONS = [
  { id: 'featured', label: 'Featured' },
  { id: 'newest', label: 'Newest added' },
  { id: 'popular', label: 'Most popular' },
  { id: 'title_asc', label: 'Title (A–Z)' },
  { id: 'price_asc', label: 'Price: low to high' },
  { id: 'price_desc', label: 'Price: high to low' },
];

const PRICE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'free', label: 'Free' },
  { id: 'paid', label: 'Paid' },
  { id: 'under_100', label: 'Under ₹100' },
  { id: '100_300', label: '₹100–300' },
  { id: 'above_300', label: 'Above ₹300' },
];

const FORMAT_FILTERS = ['E-book', 'Audio + text', 'Short read'];

const TIME_FILTERS = [
  { id: 'all', label: 'Any length' },
  { id: 'under_30', label: 'Under 30 min' },
  { id: '30_60', label: '30–60 min' },
  { id: 'over_60', label: 'Over 60 min' },
];

function LibraryCover({ src, alt, className = '' }) {
  const [status, setStatus] = useState(src ? 'loading' : 'error');
  const imgRef = useRef(null);

  useEffect(() => {
    if (!src) {
      setStatus('error');
      return;
    }
    const img = imgRef.current;
    if (img && img.complete) {
      setStatus(img.naturalWidth > 0 ? 'loaded' : 'error');
    } else {
      setStatus('loading');
    }
  }, [src]);

  if (!src || status === 'error') {
    return null;
  }

  return (
    <>
      {status === 'loading' && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-gradient-to-br from-[#EAE5F3] via-[#F7F5FC] to-[#E2DCEF]"
        />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`${className} transition-opacity duration-300 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </>
  );
}

function mapStoreBookToLibrary(book) {
  const isFree = Boolean(book.is_free);
  const priceNum = Number(book.price || 0);
  const rentNum = Number(book.rent_price || priceNum || 0);
  const estMinutes = Math.max(1, Math.round((book.page_count || 10) * 1.5));
  return {
    id: book.id,
    slug: book.slug,
    title: book.title,
    author: book.author,
    verified: true,
    isFree,
    hasAccess: Boolean(book.has_access || isFree),
    price: priceNum,
    buyPrice: priceNum,
    rentPrice: rentNum,
    priceLabel: isFree ? 'Free' : `₹${priceNum.toFixed(0)}`,
    rating: Number(book.rating || 0),
    badge: book.badge || '',
    synopsis: book.description || '',
    genre: book.category_name || 'General',
    categoryId: book.category_slug || '',
    format: 'E-book',
    readTime: `${estMinutes} min read`,
    readingMinutes: estMinutes,
    pageCount: book.page_count || 0,
    section: book.section || '',
    isFeatured: Boolean(book.is_featured),
    isPurchased: Boolean(book.has_access),
    description: book.description || '',
    coverUrl: book.cover_url || null,
    publishedAt: book.published_at || book.created_at || null,
    popularityScore: Number(book.popularity_score || 0),
  };
}

export default function LibrarySection({
  onOpenReader,
  onSelectBook,
  savedIds,
  onToggleSaveBook,
  initialTab = 'all',
}) {
  const queryClient = useQueryClient();
  const [currentPage, setCurrentPage] = useState(1);

  const { data: libraryPage, isLoading } = useQuery({
    queryKey: ['library-books', currentPage],
    queryFn: async () => {
      const data = await bookstoreApi.listPublicBooks({ page: currentPage, pageSize: ITEMS_PER_PAGE });
      if (Array.isArray(data)) {
        return {
          items: data.map(mapStoreBookToLibrary),
          count: data.length,
          totalPages: 1,
        };
      }
      return {
        items: Array.isArray(data?.results) ? data.results.map(mapStoreBookToLibrary) : [],
        count: Number(data?.count || 0),
        totalPages: Number(data?.total_pages || 1),
      };
    },
    staleTime: 15 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const books = libraryPage?.items || [];

  const [shelfTab, setShelfTab] = useState(initialTab || 'all'); // all | owned

  useEffect(() => {
    setShelfTab(initialTab || 'all');
  }, [initialTab]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('featured');
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [showAllGenres, setShowAllGenres] = useState(false);

  // Filter state
  const [selectedGenres, setSelectedGenres] = useState([]);
  const [selectedPrice, setSelectedPrice] = useState('all');
  const [selectedFormat, setSelectedFormat] = useState('all');
  const [selectedTime, setSelectedTime] = useState('all');

  // Pending drawer filter state (applied when clicking "Apply filters")
  const [draftGenres, setDraftGenres] = useState([]);
  const [draftPrice, setDraftPrice] = useState('all');
  const [draftFormat, setDraftFormat] = useState('all');
  const [draftTime, setDraftTime] = useState('all');

  // Checkout state
  const [buyingBookId, setBuyingBookId] = useState(null);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const sortRef = useRef(null);

  useEffect(() => {
    const close = (e) => {
      if (sortRef.current && !sortRef.current.contains(e.target)) {
        setIsSortOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const openFiltersDrawer = () => {
    setDraftGenres(selectedGenres);
    setDraftPrice(selectedPrice);
    setDraftFormat(selectedFormat);
    setDraftTime(selectedTime);
    setIsFiltersOpen(true);
  };

  const applyFilters = () => {
    setSelectedGenres(draftGenres);
    setSelectedPrice(draftPrice);
    setSelectedFormat(draftFormat);
    setSelectedTime(draftTime);
    setCurrentPage(1);
    setIsFiltersOpen(false);
  };

  const clearAllFilters = () => {
    setDraftGenres([]);
    setDraftPrice('all');
    setDraftFormat('all');
    setDraftTime('all');
    setSelectedGenres([]);
    setSelectedPrice('all');
    setSelectedFormat('all');
    setSelectedTime('all');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const toggleDraftGenre = (g) => {
    setDraftGenres((prev) =>
      prev.includes(g) ? prev.filter((item) => item !== g) : [...prev, g]
    );
  };

  const activeFiltersCount =
    selectedGenres.length +
    (selectedPrice !== 'all' ? 1 : 0) +
    (selectedFormat !== 'all' ? 1 : 0) +
    (selectedTime !== 'all' ? 1 : 0);

  const bannerBooks = useMemo(() => {
    if (!books.length) return [];
    const assigned = books.filter((b) => b.section === 'library_banner');
    if (assigned.length > 0) return assigned.slice(0, 5);
    const featuredFirst = [...books].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
    return featuredFirst.slice(0, 5);
  }, [books]);

  const [activeSlide, setActiveSlide] = useState(0);
  const [isBannerPaused, setIsBannerPaused] = useState(false);

  useEffect(() => {
    if (bannerBooks.length <= 1 || isBannerPaused) return;
    const id = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % bannerBooks.length);
    }, 5000);
    return () => clearInterval(id);
  }, [bannerBooks.length, isBannerPaused]);

  const safeSlideIndex = bannerBooks.length ? activeSlide % bannerBooks.length : 0;
  const featuredBook = bannerBooks[safeSlideIndex] || null;
  const goPrevSlide = (e) => {
    e.stopPropagation();
    if (bannerBooks.length <= 1) return;
    setActiveSlide((prev) => (prev - 1 + bannerBooks.length) % bannerBooks.length);
  };
  const goNextSlide = (e) => {
    e.stopPropagation();
    if (bannerBooks.length <= 1) return;
    setActiveSlide((prev) => (prev + 1) % bannerBooks.length);
  };

  const filteredBooks = useMemo(() => {
    let list = books.filter((book) => {
      if (shelfTab === 'owned' && !(book.isFree || book.isPurchased)) return false;
      if (searchQuery.trim() && !matchesBookSearch(book, searchQuery)) return false;
      if (
        selectedGenres.length > 0 &&
        !selectedGenres.some((g) => (book.genre || '').toLowerCase() === g.toLowerCase())
      ) {
        return false;
      }
      if (selectedPrice === 'free' && !book.isFree) return false;
      if (selectedPrice === 'paid' && book.isFree) return false;
      if (selectedPrice === 'under_100' && (book.isFree || book.price >= 100)) return false;
      if (selectedPrice === '100_300' && (book.isFree || book.price < 100 || book.price > 300)) return false;
      if (selectedPrice === 'above_300' && (book.isFree || book.price <= 300)) return false;
      if (selectedTime === 'under_30' && book.readingMinutes >= 30) return false;
      if (selectedTime === '30_60' && (book.readingMinutes < 30 || book.readingMinutes > 60)) return false;
      if (selectedTime === 'over_60' && book.readingMinutes <= 60) return false;
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'newest') {
      sorted.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
    } else if (sortBy === 'popular') {
      sorted.sort((a, b) => b.popularityScore - a.popularityScore);
    } else if (sortBy === 'title_asc') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'price_asc') {
      sorted.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => b.price - a.price);
    } else {
      sorted.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
    }
    return sorted;
  }, [books, shelfTab, searchQuery, selectedGenres, selectedPrice, selectedTime, sortBy]);

  const hasClientFilters =
    shelfTab === 'owned' ||
    Boolean(searchQuery.trim()) ||
    selectedGenres.length > 0 ||
    selectedPrice !== 'all' ||
    selectedTime !== 'all';
  const totalPages = hasClientFilters
    ? Math.max(1, Math.ceil(filteredBooks.length / ITEMS_PER_PAGE))
    : Math.max(1, libraryPage?.totalPages || 1);
  const safePage = Math.min(currentPage, totalPages);
  const paginatedBooks = hasClientFilters
    ? filteredBooks.slice(0, ITEMS_PER_PAGE)
    : filteredBooks;

  const handleBuyBook = async (e, book) => {
    e.stopPropagation();
    setErrorMsg('');
    setToast('');
    if (!book?.slug) {
      setErrorMsg('This book is not available for online checkout yet.');
      return;
    }

    setBuyingBookId(book.id);
    try {
      const ready = await loadRazorpayScript();
      if (!ready || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout. Check your connection.');
      }

      const orderResp = await paymentsApi.createBookOrder({ slug: book.slug, mode: 'buy' });
      const rzp = orderResp?.razorpay;
      if (!rzp?.key_id || !rzp?.order_id) {
        throw new Error('Payment gateway is not configured on the server.');
      }

      const instance = new window.Razorpay({
        key: rzp.key_id,
        amount: rzp.amount,
        currency: rzp.currency || 'INR',
        name: 'NeuroReader',
        description: `${book.title} (e-book purchase)`,
        order_id: rzp.order_id,
        theme: { color: '#4B3AE8' },
        handler: async (response) => {
          setToast('Verifying payment securely...');
          try {
            await paymentsApi.verifyBookPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            queryClient.invalidateQueries({ queryKey: ['library-books'] });
            setToast(`Payment verified! "${book.title}" is unlocked in your library.`);
            setTimeout(() => setToast(''), 4000);
          } catch (err) {
            setToast('');
            setErrorMsg(err?.message || 'Payment verification failed.');
          } finally {
            setBuyingBookId(null);
          }
        },
        modal: {
          ondismiss: () => {
            setBuyingBookId(null);
            setToast('');
          },
        },
      });
      instance.on('payment.failed', (resp) => {
        setBuyingBookId(null);
        setToast('');
        setErrorMsg(resp?.error?.description || 'Payment failed. Please try again.');
      });
      instance.open();
    } catch (err) {
      setBuyingBookId(null);
      setErrorMsg(
        err?.status === 401
          ? 'Please sign in to buy this book.'
          : err?.message || 'Unable to start payment.'
      );
    }
  };

  const visibleGenres = showAllGenres ? libraryGenres : libraryGenres.slice(0, 7);
  const currentSortLabel = SORT_OPTIONS.find((s) => s.id === sortBy)?.label || 'Featured';

  return (
    <div className="space-y-6 sm:space-y-8 pb-8">
      {/* ── 1. Editorial Header ─────────────────────────────────────────────── */}
      <div>
        <h1 className="font-editorial text-3xl sm:text-[38px] font-bold text-[#1A1525] tracking-[-0.02em] leading-tight">
          My Library
        </h1>
        <p className="text-xs sm:text-sm text-[#6E677A] mt-1">
          Curated books from the NeuroReader catalog. Ready to read your way.
        </p>
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs sm:text-sm font-medium text-rose-700">
          {errorMsg}
        </div>
      )}
      {toast && (
        <div className="rounded-xl bg-[#EFEBFD] border border-[#D7CEF9] px-4 py-3 text-xs sm:text-sm font-medium text-[#3526B8] flex items-center gap-2">
          <Check className="w-4 h-4 flex-shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* ── 2. Featured Library Banner Carousel (Admin picks up to 5) ───────── */}
      {featuredBook && (
        <section
          aria-label="Featured library books"
          onMouseEnter={() => setIsBannerPaused(true)}
          onMouseLeave={() => setIsBannerPaused(false)}
          className="relative w-full"
        >
          <div className="relative overflow-hidden rounded-2xl sm:rounded-[24px]">
            <div
              onClick={() => (onSelectBook ? onSelectBook(featuredBook) : onOpenReader?.(featuredBook))}
              className="relative w-full rounded-2xl sm:rounded-[24px] bg-gradient-to-r from-[#14182E] via-[#24245C] to-[#4B3AE8] text-white overflow-hidden shadow-[0_14px_34px_rgba(20,16,44,0.18)] min-h-[240px] sm:min-h-[275px] lg:min-h-[300px] flex items-center cursor-pointer group transition-all duration-500"
            >
              {/* Ambient Glows */}
              <div className="pointer-events-none absolute -top-20 left-1/3 w-72 h-72 rounded-full bg-white/10 blur-[80px]" />
              <div className="pointer-events-none absolute -bottom-24 right-10 w-64 h-64 rounded-full bg-[#A29BFE]/20 blur-[90px]" />

              <div className="relative z-10 w-full px-5 py-7 sm:px-14 sm:py-8 lg:px-16 grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10 items-center">
                {/* Left Visual: Tilted Real Book Cover */}
                <div className="hidden md:flex md:col-span-4 items-center justify-center">
                  <div className="relative flex items-center justify-center h-[195px] lg:h-[225px] w-full">
                    <div className="relative w-[118px] lg:w-[138px] aspect-[2/3] rounded-xl overflow-hidden shadow-[0_18px_36px_rgba(0,0,0,0.45)] border border-white/25 bg-[#1B1630] transform rotate-3 group-hover:rotate-0 transition-transform duration-300">
                      <LibraryCover
                        src={featuredBook.coverUrl}
                        alt={featuredBook.title}
                        className="w-full h-full object-cover"
                      />
                      {!featuredBook.coverUrl && (
                        <div className="absolute inset-0 flex flex-col justify-between p-3 text-white bg-gradient-to-br from-[#2E2563] to-[#4B3AE8]">
                          <span className="text-[9px] uppercase tracking-wider text-white/75">E-book</span>
                          <span className="font-editorial text-sm font-bold leading-tight line-clamp-3">
                            {featuredBook.title}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Editorial Content */}
                <div className="md:col-span-8 flex flex-col justify-center min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-2.5">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.14em] uppercase bg-white/15 backdrop-blur-xs border border-white/20 text-white px-2.5 py-1 rounded-full">
                      <Sparkles className="w-3 h-3" />
                      <span>Featured Pick</span>
                    </span>
                    <span className="text-[11px] font-medium text-white/80 bg-white/10 border border-white/15 px-2.5 py-1 rounded-full">
                      {featuredBook.genre}
                    </span>
                    {featuredBook.readTime && (
                      <span className="text-[11px] font-medium text-white/80 bg-white/10 border border-white/15 px-2.5 py-1 rounded-full">
                        {featuredBook.readTime}
                      </span>
                    )}
                  </div>

                  <h2 className="font-editorial text-2xl sm:text-[34px] lg:text-[38px] font-bold text-white leading-[1.12] tracking-tight truncate">
                    {featuredBook.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-white/80 mt-2 line-clamp-2 max-w-xl">
                    {featuredBook.description || `By ${featuredBook.author} — ready to read with dyslexia-friendly fonts and AI Neurochat.`}
                  </p>

                  {/* Action Row */}
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2.5 rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 px-3.5 py-2">
                      <div className="w-8 h-8 rounded-lg bg-white text-[#24245C] flex items-center justify-center flex-shrink-0">
                        <BookOpen className="w-4 h-4" />
                      </div>
                      <div className="leading-tight min-w-0">
                        <span className="block text-[9.5px] font-bold uppercase tracking-[0.12em] text-white/70">
                          {featuredBook.isFree || featuredBook.isPurchased ? 'Ready to read' : 'Library Edition'}
                        </span>
                        <span className="block text-xs sm:text-sm font-bold text-white truncate max-w-[180px]">
                          {featuredBook.author}
                          {!featuredBook.isFree && !featuredBook.isPurchased && featuredBook.priceLabel
                            ? ` · ${featuredBook.priceLabel}`
                            : ' · Free'}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (featuredBook.isFree || featuredBook.isPurchased) {
                          onOpenReader?.(featuredBook);
                        } else if (onSelectBook) {
                          onSelectBook(featuredBook);
                        } else {
                          handleBuyBook(e, featuredBook);
                        }
                      }}
                      className="inline-flex items-center gap-2 bg-white hover:bg-[#F3EEFF] text-[#1A1233] font-bold text-xs sm:text-sm px-5 py-2.5 rounded-full shadow-md transition-all active:scale-95 cursor-pointer"
                    >
                      <span>
                        {featuredBook.isFree || featuredBook.isPurchased
                          ? 'Read book'
                          : `Buy · ${featuredBook.priceLabel}`}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectBook?.(featuredBook);
                      }}
                      className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 border border-white/25 text-white font-semibold text-xs sm:text-sm px-4 py-2.5 rounded-full transition-colors cursor-pointer"
                    >
                      <span>View details</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Left / Right Arrows */}
              {bannerBooks.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Previous featured book"
                    onClick={goPrevSlide}
                    className="absolute left-2.5 sm:left-4 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/30 hover:bg-black/50 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next featured book"
                    onClick={goNextSlide}
                    className="absolute right-2.5 sm:right-4 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/30 hover:bg-black/50 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                </>
              )}

              {/* Bottom Pagination Dots */}
              {bannerBooks.length > 1 && (
                <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
                  {bannerBooks.map((b, idx) => (
                    <button
                      key={b.id}
                      type="button"
                      aria-label={`Show slide ${idx + 1}: ${b.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveSlide(idx);
                      }}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        idx === safeSlideIndex ? 'w-6 bg-white' : 'w-1.5 bg-white/45 hover:bg-white/75'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ── 3. "Your bookshelf" Toolbar Row ─────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-editorial text-xl sm:text-2xl font-bold text-[#1A1525]">
            Your bookshelf
          </h2>

          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F4F1F9] border border-[#E7E2F0]">
            {[
              { id: 'all', label: 'All titles' },
              { id: 'owned', label: 'Owned' },
            ].map((tab) => {
              const active = shelfTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setShelfTab(tab.id);
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-[#2B1645] text-white shadow-2xs'
                      : 'text-[#6E677A] hover:text-[#1A1525]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          {/* Inline Search */}
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#837C91] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search books, authors or genres..."
              className="w-full bg-white hover:border-[#CFC7DF] focus:border-[#4B3AE8] border border-[#E6E2EE] rounded-full pl-9 pr-8 py-2 text-xs text-[#1A1525] placeholder-[#8E879B] focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#837C91] hover:text-[#1A1525] cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filters Button */}
          <button
            type="button"
            onClick={openFiltersDrawer}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeFiltersCount > 0
                ? 'bg-[#EFEBFD] border-[#C9BEF5] text-[#4B3AE8]'
                : 'bg-white border-[#E6E2EE] text-[#1A1525] hover:bg-[#F7F5FC]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filters</span>
            {activeFiltersCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#4B3AE8] text-white text-[10px]">
                {activeFiltersCount}
              </span>
            )}
          </button>

          {/* Sort Dropdown */}
          <div className="relative" ref={sortRef}>
            <button
              type="button"
              onClick={() => setIsSortOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-[#E6E2EE] hover:bg-[#F7F5FC] text-xs font-semibold text-[#1A1525] whitespace-nowrap cursor-pointer"
            >
              <span>{currentSortLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#6E677A]" />
            </button>

            {isSortOpen && (
              <div className="absolute right-0 mt-2 w-48 rounded-2xl bg-white border border-[#E6E2EE] shadow-xl py-1.5 z-30">
                {SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSortBy(opt.id);
                        setIsSortOpen(false);
                      }}
                      className={`w-full text-left px-4 py-2 text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFEBFD] text-[#4B3AE8] font-bold'
                          : 'text-[#3A3544] hover:bg-[#F7F5FC] font-medium'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {active && <Check className="w-3.5 h-3.5" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── 4. Bookshelf Grid ───────────────────────────────────────────────── */}
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="rounded-2xl border border-[#ECE8F4] bg-white overflow-hidden animate-pulse">
              <div className="h-52 bg-[#F2EFF8]" />
              <div className="p-3.5 space-y-2">
                <div className="h-3.5 w-3/4 rounded bg-[#ECE8F4]" />
                <div className="h-3 w-1/2 rounded bg-[#F2EFF8]" />
                <div className="h-7 w-full rounded-full bg-[#F2EFF8] mt-3" />
              </div>
            </div>
          ))}
        </div>
      ) : paginatedBooks.length === 0 ? (
        <div className="rounded-2xl border border-[#EAE6F0] bg-white p-12 text-center">
          <BookOpen className="w-10 h-10 text-[#9B94A8] mx-auto mb-3" />
          <h3 className="font-editorial text-lg font-bold text-[#1A1525]">
            No matching books found
          </h3>
          <p className="text-xs text-[#6E677A] mt-1 mb-4">
            Try clearing your search or filters to view all published books.
          </p>
          <button
            type="button"
            onClick={clearAllFilters}
            className="px-5 py-2 rounded-full bg-[#4B3AE8] hover:bg-[#3C2CD6] text-white text-xs font-bold cursor-pointer"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {paginatedBooks.map((book, idx) => {
            const isReadable = book.isFree || book.isPurchased;
            const backdrop = CARD_BACKDROPS[idx % CARD_BACKDROPS.length];

            return (
              <article
                key={book.id}
                onClick={() => (onSelectBook ? onSelectBook(book) : onOpenReader?.(book))}
                className="group bg-white border border-[#EAE6F0] hover:border-[#CFC5E3] rounded-2xl overflow-hidden flex flex-col justify-between transition-all hover:shadow-[0_12px_28px_rgba(24,16,44,0.08)] cursor-pointer"
              >
                {/* Vertical Book Cover Showcase */}
                <div className={`relative ${backdrop} px-5 py-5 flex items-center justify-center`}>
                  {onToggleSaveBook && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSaveBook(book);
                      }}
                      aria-label={savedIds?.has(book.id) ? 'Remove from saved' : 'Save book'}
                      title={savedIds?.has(book.id) ? 'Saved' : 'Save book'}
                      className={`absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors shadow-xs cursor-pointer ${
                        savedIds?.has(book.id)
                          ? 'bg-[#4B3AE8] text-white'
                          : 'bg-white/90 text-[#6E677A] hover:text-[#4B3AE8] hover:bg-white border border-[#E6E2F0]'
                      }`}
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${savedIds?.has(book.id) ? 'fill-current' : ''}`} />
                    </button>
                  )}
                  <div className="relative w-full max-w-[126px] aspect-[2/3] rounded-lg overflow-hidden shadow-[0_10px_22px_rgba(20,16,44,0.18)] group-hover:-translate-y-1 transition-transform duration-300 bg-[#2C1B44]">
                    <LibraryCover
                      src={book.coverUrl}
                      alt={book.title}
                      className="w-full h-full object-cover"
                    />
                    {!book.coverUrl && (
                      <div className="absolute inset-0 flex flex-col justify-between p-3 text-white">
                        <span className="text-[8.5px] uppercase tracking-wider text-white/70">
                          {book.genre}
                        </span>
                        <span className="font-editorial text-xs font-bold leading-snug line-clamp-3">
                          {book.title}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Book Metadata & CTA */}
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="text-xs sm:text-[13px] font-extrabold text-[#1A1525] group-hover:text-[#4B3AE8] transition-colors line-clamp-2 leading-snug">
                      {book.title}
                    </h3>
                    <p className="text-[11px] text-[#6E677A] truncate mt-0.5">{book.author}</p>
                    <p className="text-[10.5px] text-[#8E879B] truncate mt-0.5">{book.genre}</p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#F2EEF7]">
                    <span className="text-xs font-extrabold text-[#1A1525] tabular-nums">
                      {book.isPurchased
                        ? 'Owned'
                        : book.isFree
                        ? 'Free'
                        : book.priceLabel}
                    </span>

                    <button
                      type="button"
                      disabled={buyingBookId === book.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isReadable) {
                          onOpenReader?.(book);
                        } else if (onSelectBook) {
                          onSelectBook(book);
                        } else {
                          handleBuyBook(e, book);
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer disabled:opacity-60 ${
                        isReadable
                          ? 'bg-[#2B1645] hover:bg-[#3F2164] text-white'
                          : 'bg-[#4B3AE8] hover:bg-[#3C2CD6] text-white'
                      }`}
                    >
                      {buyingBookId === book.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <>
                          <span>{isReadable ? 'Read' : 'Buy'}</span>
                          <ArrowRight className="w-3 h-3" />
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-2">
          <button
            type="button"
            disabled={safePage === 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="px-3.5 py-1.5 rounded-full border border-[#E6E2EE] bg-white text-xs font-semibold text-[#1A1525] disabled:opacity-40 cursor-pointer"
          >
            Previous
          </button>
          <span className="text-xs font-semibold text-[#6E677A] tabular-nums px-2">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage === totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="px-3.5 py-1.5 rounded-full border border-[#E6E2EE] bg-white text-xs font-semibold text-[#1A1525] disabled:opacity-40 cursor-pointer"
          >
            Next
          </button>
        </div>
      )}

      {/* ── 5. Slide-Over Filters Drawer ────────────────────────────────────── */}
      {isFiltersOpen && (
        <div
          className="fixed inset-x-0 top-0 bottom-16 md:bottom-0 z-50 bg-[#1A1525]/35 backdrop-blur-[2px] flex justify-end"
          onClick={() => setIsFiltersOpen(false)}
        >
          <div
            className="w-full max-w-sm h-full bg-white shadow-2xl flex flex-col justify-between border-l border-[#E6E2EE]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-6 py-5 border-b border-[#EFEBF4] flex items-start justify-between gap-3">
              <div>
                <h3 className="font-editorial text-xl font-bold text-[#1A1525]">Filters</h3>
                <p className="text-xs text-[#6E677A] mt-0.5">
                  Refine your bookshelf by genre, price, format, or length.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFiltersOpen(false)}
                className="p-2 rounded-full text-[#6E677A] hover:bg-[#F5F3FA] cursor-pointer"
                aria-label="Close filters"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Genre */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#6E677A] mb-2.5">
                  Genre
                </p>
                <div className="flex flex-wrap gap-2">
                  {visibleGenres.map((genre) => {
                    const active = draftGenres.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => toggleDraftGenre(genre)}
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFEBFD] border-[#4B3AE8] text-[#4B3AE8] font-semibold'
                            : 'bg-white border-[#E6E2EE] text-[#3A3544] hover:border-[#CFC5E3]'
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
                {libraryGenres.length > 7 && (
                  <button
                    type="button"
                    onClick={() => setShowAllGenres((v) => !v)}
                    className="mt-2.5 text-xs font-semibold text-[#4B3AE8] hover:underline cursor-pointer"
                  >
                    {showAllGenres ? 'Show fewer genres' : `Show all ${libraryGenres.length} genres`}
                  </button>
                )}
              </div>

              {/* Price */}
              <div className="pt-4 border-t border-[#F2EEF7]">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#6E677A] mb-2.5">
                  Price
                </p>
                <div className="flex flex-wrap gap-2">
                  {PRICE_FILTERS.map((opt) => {
                    const active = draftPrice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftPrice(opt.id)}
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFEBFD] border-[#4B3AE8] text-[#4B3AE8] font-semibold'
                            : 'bg-white border-[#E6E2EE] text-[#3A3544] hover:border-[#CFC5E3]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Format */}
              <div className="pt-4 border-t border-[#F2EEF7]">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#6E677A] mb-2.5">
                  Format
                </p>
                <div className="flex flex-wrap gap-2">
                  {FORMAT_FILTERS.map((fmt) => {
                    const active = draftFormat === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setDraftFormat(active ? 'all' : fmt)}
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFEBFD] border-[#4B3AE8] text-[#4B3AE8] font-semibold'
                            : 'bg-white border-[#E6E2EE] text-[#3A3544] hover:border-[#CFC5E3]'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Reading Time */}
              <div className="pt-4 border-t border-[#F2EEF7]">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#6E677A] mb-2.5">
                  Reading time
                </p>
                <div className="flex flex-wrap gap-2">
                  {TIME_FILTERS.map((opt) => {
                    const active = draftTime === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftTime(opt.id)}
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFEBFD] border-[#4B3AE8] text-[#4B3AE8] font-semibold'
                            : 'bg-white border-[#E6E2EE] text-[#3A3544] hover:border-[#CFC5E3]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="px-6 py-4 border-t border-[#EFEBF4] flex items-center gap-3">
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-4 py-2.5 rounded-full border border-[#E6E2EE] text-xs font-semibold text-[#5E5A68] hover:bg-[#F5F3FA] cursor-pointer"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={applyFilters}
                className="flex-1 py-2.5 rounded-full bg-[#4B3AE8] hover:bg-[#3C2CD6] text-white text-xs font-bold shadow-sm cursor-pointer"
              >
                Apply filters
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
