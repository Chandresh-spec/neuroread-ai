import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  BookOpen,
  Star,
  ArrowLeft,
  Sparkles,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { bookstoreApi } from '../utils/bookstoreApi';

export default function BookstoreSection({ isAuthenticated, onRequireLogin }) {
  const [books, setBooks] = useState([]);
  const [featured, setFeatured] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedBook, setSelectedBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [pricing, setPricing] = useState('all');
  const [sort, setSort] = useState('newest');
  const [openingPdf, setOpeningPdf] = useState(false);

  const loadStore = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [booksRes, featRes, catRes] = await Promise.all([
        bookstoreApi.listPublicBooks({ search, category, pricing, sort }),
        bookstoreApi.getFeaturedBooks(),
        bookstoreApi.getCategories(),
      ]);
      setBooks(Array.isArray(booksRes) ? booksRes : []);
      setFeatured(Array.isArray(featRes) ? featRes : []);
      setCategories(Array.isArray(catRes) ? catRes : []);
    } catch (err) {
      setError(err?.message || 'Could not load bookstore.');
    } finally {
      setLoading(false);
    }
  }, [search, category, pricing, sort]);

  useEffect(() => {
    loadStore();
  }, [loadStore]);

  const handleOpenBook = async (slug) => {
    try {
      const detail = await bookstoreApi.getPublicBook(slug);
      setSelectedBook(detail);
    } catch (err) {
      setError(err?.message || 'Could not load book details.');
    }
  };

  const handleAccessBook = async (book) => {
    if (!isAuthenticated) {
      onRequireLogin?.();
      return;
    }
    setOpeningPdf(true);
    setError('');
    try {
      const res = await bookstoreApi.accessBook(book.slug);
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(err?.message || 'Could not open book.');
    } finally {
      setOpeningPdf(false);
    }
  };

  if (selectedBook) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedBook(null)}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#52525B] hover:text-[#141416]"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Bookstore
        </button>

        {error && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
            <AlertCircle className="w-4 h-4" /> {error}
          </div>
        )}

        <div className="bg-white border border-[#E5E5EA] rounded-3xl p-6 sm:p-8 grid grid-cols-1 md:grid-cols-[260px_1fr] gap-8">
          <div className="aspect-[2/3] rounded-2xl bg-[#EFEBFD] overflow-hidden flex items-center justify-center shadow-md">
            {selectedBook.cover_url ? (
              <img src={selectedBook.cover_url} alt={selectedBook.title} className="w-full h-full object-cover" />
            ) : (
              <BookOpen className="w-12 h-12 text-[#4B3AE8]" />
            )}
          </div>
          <div className="space-y-4">
            <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-[#EFEBFD] text-[#4B3AE8]">
              {selectedBook.category_name}
            </span>
            <h1 className="text-3xl font-extrabold text-[#141416] tracking-tight">{selectedBook.title}</h1>
            {selectedBook.subtitle && <p className="text-base text-[#64606E]">{selectedBook.subtitle}</p>}
            <p className="text-sm text-[#52525B]">by <strong className="text-[#141416]">{selectedBook.author}</strong></p>
            <p className="text-sm text-[#3F3F46] leading-relaxed">{selectedBook.description}</p>

            <div className="flex flex-wrap gap-6 text-xs text-[#64606E] pt-2 border-t border-[#ECECF2]">
              <span>Language: <strong className="text-[#141416]">{selectedBook.language}</strong></span>
              <span>Pages: <strong className="text-[#141416]">{selectedBook.page_count}</strong></span>
              {selectedBook.rating > 0 && (
                <span className="inline-flex items-center gap-1"><Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" /> {selectedBook.rating}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-4">
              <div className="text-2xl font-extrabold text-[#141416]">
                {selectedBook.is_free ? 'Free' : `₹${Number(selectedBook.price).toFixed(2)}`}
              </div>
              <button
                type="button"
                disabled={openingPdf}
                onClick={() => handleAccessBook(selectedBook)}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#4B3AE8] hover:bg-[#3B2CD1] text-white text-sm font-semibold transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                <span>
                  {openingPdf
                    ? 'Preparing...'
                    : selectedBook.is_free || selectedBook.has_access
                    ? 'Read Now'
                    : 'Get & Read Now'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="rounded-3xl bg-gradient-to-br from-[#141416] via-[#1E1B3A] to-[#4B3AE8] text-white p-7 sm:p-10">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white/15 px-3 py-1 rounded-full mb-4">
          <Sparkles className="w-3.5 h-3.5" /> NeuroReader Bookstore
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight max-w-xl">
          Discover curated books published for focused minds.
        </h1>
        <p className="text-sm text-white/80 mt-2 max-w-lg">
          Every book here is reviewed, approved, and streamed securely from private cloud storage.
        </p>
        <div className="relative max-w-md mt-6">
          <Search className="w-4 h-4 text-[#736E7D] absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search books or authors..."
            className="w-full pl-11 pr-4 py-2.5 rounded-full bg-white text-[#141416] text-sm focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          <AlertCircle className="w-4 h-4" /> {error}
        </div>
      )}

      {/* Featured */}
      {featured.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-[#141416]">Featured Books</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {featured.map((book) => (
              <BookCard key={book.id} book={book} onOpen={() => handleOpenBook(book.slug)} />
            ))}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {['all', 'free', 'paid'].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPricing(p)}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${
                pricing === p ? 'bg-[#141416] text-white' : 'bg-white border border-[#E5E5EA] text-[#52525B]'
              }`}
            >
              {p === 'paid' ? 'Premium' : p}
            </button>
          ))}
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-1.5 rounded-full text-xs font-semibold border border-[#E5E5EA] bg-white"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.slug}>{c.name} ({c.book_count || 0})</option>
            ))}
          </select>
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="px-3 py-1.5 rounded-full text-xs font-semibold border border-[#E5E5EA] bg-white"
        >
          <option value="newest">Recently Added</option>
          <option value="popular">Popular</option>
          <option value="title">Title (A-Z)</option>
        </select>
      </div>

      {/* Book Grid */}
      {loading ? (
        <div className="py-12 text-center text-sm text-[#64606E]">Loading published books...</div>
      ) : books.length === 0 ? (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-12 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-[#4B3AE8] mx-auto" />
          <p className="font-bold text-[#141416]">No published books yet</p>
          <p className="text-xs text-[#64606E]">Books approved and published from the Admin Dashboard appear here automatically.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
          {books.map((book) => (
            <BookCard key={book.id} book={book} onOpen={() => handleOpenBook(book.slug)} />
          ))}
        </div>
      )}
    </div>
  );
}

function BookCard({ book, onOpen }) {
  return (
    <div
      onClick={onOpen}
      className="group cursor-pointer bg-white border border-[#E5E5EA] rounded-2xl p-3 hover:-translate-y-1 hover:shadow-lg transition-all duration-200 flex flex-col"
    >
      <div className="aspect-[2/3] rounded-xl bg-[#EFEBFD] overflow-hidden mb-3 flex items-center justify-center">
        {book.cover_url ? (
          <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        ) : (
          <BookOpen className="w-8 h-8 text-[#4B3AE8]" />
        )}
      </div>
      <span className="text-[10px] font-bold uppercase tracking-wider text-[#4B3AE8]">{book.category_name}</span>
      <h3 className="text-sm font-bold text-[#141416] line-clamp-1 mt-0.5">{book.title}</h3>
      <p className="text-xs text-[#64606E] line-clamp-1">{book.author}</p>
      <div className="mt-auto pt-3 flex items-center justify-between">
        <span className={`text-xs font-extrabold ${book.is_free ? 'text-emerald-600' : 'text-[#141416]'}`}>
          {book.is_free ? 'Free' : `₹${Number(book.price).toFixed(2)}`}
        </span>
        <span className="text-[11px] font-semibold text-[#4B3AE8]">View Details &rarr;</span>
      </div>
    </div>
  );
}
