import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  CheckCircle2,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react';
import { bookstoreApi } from '../utils/bookstoreApi';
import { BOOK_CATEGORIES } from '../data/libraryBooksData';

const STATUS_LABELS = {
  PUBLISHED: 'Published',
  PENDING_REVIEW: 'Pending',
  DRAFT: 'Draft',
  CHANGES_REQUESTED: 'Changes requested',
  UNPUBLISHED: 'Hidden',
  REJECTED: 'Rejected',
};

const ACTIVITY_LABELS = {
  BOOK_CREATED: 'Book created',
  BOOK_UPDATED: 'Book updated',
  COVER_UPLOADED: 'Cover uploaded',
  PDF_UPLOADED: 'PDF uploaded',
  BOOK_PUBLISH: 'Book published',
  BOOK_UNPUBLISH: 'Book hidden',
  BOOK_REJECT: 'Book rejected',
  BOOK_REVIEW: 'Book reviewed',
};

function getStatusTextClass(status) {
  switch (status) {
    case 'PUBLISHED':
      return 'font-semibold text-[#0A0A0A]';
    case 'PENDING_REVIEW':
    case 'CHANGES_REQUESTED':
      return 'italic text-[#0A0A0A]';
    case 'REJECTED':
      return 'text-[#5C5C5C] line-through';
    case 'UNPUBLISHED':
    case 'DRAFT':
    default:
      return 'text-[#5C5C5C]';
  }
}

const BADGE_OPTIONS = [
  { value: '', label: 'None' },
  { value: 'TRENDING', label: 'Trending' },
  { value: 'MOST POPULAR', label: 'Most popular' },
  { value: "EDITOR'S PICK", label: 'Editor’s pick' },
  { value: 'FICTION FAVOURITE', label: 'Fiction favourite' },
  { value: 'READER CHOICE', label: 'Reader choice' },
  { value: 'MINDFUL PICK', label: 'Mindful pick' },
  { value: 'WELLBEING', label: 'Wellbeing' },
];

function getTodayDateInput() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const EMPTY_FORM = {
  title: '',
  subtitle: '',
  author: '',
  description: '',
  category_name: 'Self-Help & Personal Development',
  isbn: '',
  language: 'English',
  publication_date: getTodayDateInput(),
  page_count: 1,
  tags: '',
  is_free: true,
  price: '0',
  rent_price: '0',
  original_price: '',
  discount_percentage: 0,
  badge: '',
  section: 'trending',
  is_featured: false,
  status: 'DRAFT',
};

const SECTION_OPTIONS = [
  { value: 'library', label: 'None' },
  { value: 'trending', label: 'Trending' },
  { value: 'most_read', label: 'Most read this week' },
  { value: 'free_classics', label: 'New arrivals' },
  { value: 'library_banner', label: 'Library Banner (max 5)' },
];

export default function AdminBookDashboard({ onBack }) {
  const [view, setView] = useState('list'); // list | tags | form | review
  const [stats, setStats] = useState({ counts: {}, recent_activity: [] });
  const [books, setBooks] = useState([]);
  const [allBooksForTags, setAllBooksForTags] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sort, setSort] = useState('newest');

  // Dedicated Topics & Tags manager state
  const [tagSearch, setTagSearch] = useState('');
  const [badgeFilter, setBadgeFilter] = useState('ALL');
  const [newTagInputs, setNewTagInputs] = useState({});
  const [savingBookId, setSavingBookId] = useState(null);

  const [editingBook, setEditingBook] = useState(null);
  const [reviewBook, setReviewBook] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [coverFile, setCoverFile] = useState(null);
  const [pdfFile, setPdfFile] = useState(null);
  const [coverProgress, setCoverProgress] = useState(0);
  const [pdfProgress, setPdfProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const coverInputRef = useRef(null);
  const pdfInputRef = useRef(null);

  const [confirmAction, setConfirmAction] = useState(null); // { type: 'publish'|'reject'|'delete', book }
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsRes, booksRes, allRes, catsRes] = await Promise.all([
        bookstoreApi.getAdminStats(),
        bookstoreApi.listAdminBooks({ search, status: statusFilter, category: categoryFilter, sort }),
        bookstoreApi.listAdminBooks({ sort: 'newest' }),
        bookstoreApi.getCategories(),
      ]);
      setStats(statsRes || { counts: {}, recent_activity: [] });
      setBooks(Array.isArray(booksRes) ? booksRes : []);
      setAllBooksForTags(Array.isArray(allRes) ? allRes : []);
      setCategories(Array.isArray(catsRes) ? catsRes : []);
    } catch (err) {
      setError(err?.message || 'Admin access required to load book management.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, categoryFilter, sort]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openAddForm = () => {
    setError('');
    setEditingBook(null);
    setForm({
      ...EMPTY_FORM,
      publication_date: getTodayDateInput(),
    });
    setCoverFile(null);
    setPdfFile(null);
    setCoverProgress(0);
    setPdfProgress(0);
    if (coverInputRef.current) coverInputRef.current.value = '';
    if (pdfInputRef.current) pdfInputRef.current.value = '';
    setView('form');
  };

  const openEditForm = (book) => {
    setError('');
    setEditingBook(book);
    setForm({
      title: book.title || '',
      subtitle: book.subtitle || '',
      author: book.author || '',
      description: book.description || '',
      category_name: book.category_name || 'Self-Help & Personal Development',
      isbn: book.isbn || '',
      language: book.language || 'English',
      publication_date: book.publication_date || getTodayDateInput(),
      page_count: book.page_count || 1,
      tags: Array.isArray(book.tags) ? book.tags.join(', ') : '',
      is_free: Boolean(book.is_free),
      price: String(book.price ?? '0'),
      rent_price: String(book.rent_price ?? '0'),
      original_price: book.original_price ? String(book.original_price) : '',
      discount_percentage: book.discount_percentage || 0,
      badge: book.badge || '',
      section: book.section || 'trending',
      is_featured: Boolean(book.is_featured),
      status: book.status || 'DRAFT',
    });
    setCoverFile(null);
    setPdfFile(null);
    setCoverProgress(0);
    setPdfProgress(0);
    if (coverInputRef.current) coverInputRef.current.value = '';
    if (pdfInputRef.current) pdfInputRef.current.value = '';
    setView('form');
  };

  const openReview = async (book) => {
    try {
      const detail = await bookstoreApi.getAdminBook(book.id);
      setReviewBook(detail);
      setView('review');
    } catch (err) {
      setError(err?.message || 'Could not load book details.');
    }
  };

  const handleSaveBook = async (targetStatus) => {
    if (!form.title.trim() || !form.author.trim() || !form.description.trim()) {
      setError('Title, author, and description are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        status: targetStatus || form.status,
        page_count: Math.max(1, Number(form.page_count) || 1),
        price: form.is_free ? 0 : Number(form.price) || 0,
        rent_price: form.is_free ? 0 : Number(form.rent_price) || 0,
        original_price: form.original_price ? Number(form.original_price) : null,
        discount_percentage: Math.min(100, Math.max(0, Number(form.discount_percentage) || 0)),
        publication_date: form.publication_date || null,
        tags: form.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      };

      const saved = editingBook
        ? await bookstoreApi.updateBook(editingBook.id, payload)
        : await bookstoreApi.createBook(payload);

      if (coverFile) {
        await bookstoreApi.uploadBookAsset({
          bookId: saved.id,
          kind: 'cover',
          file: coverFile,
          onProgress: setCoverProgress,
        });
      }
      if (pdfFile) {
        await bookstoreApi.uploadBookAsset({
          bookId: saved.id,
          kind: 'pdf',
          file: pdfFile,
          onProgress: setPdfProgress,
        });
      }

      flash(editingBook ? 'Book updated successfully.' : 'Book uploaded successfully.');
      setView('list');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Failed to save book.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmedAction = async () => {
    if (!confirmAction) return;
    const { type, book } = confirmAction;
    setError('');
    try {
      if (type === 'publish') {
        await bookstoreApi.publishBook(book.id);
        flash(`"${book.title}" is now published in the public bookstore.`);
      } else if (type === 'unpublish') {
        await bookstoreApi.unpublishBook(book.id);
        flash(`"${book.title}" has been unpublished.`);
      } else if (type === 'reject') {
        if (!rejectReason.trim()) {
          setError('Please enter a rejection reason.');
          return;
        }
        await bookstoreApi.rejectBook(book.id, rejectReason.trim());
        flash(`"${book.title}" was rejected.`);
      } else if (type === 'delete') {
        await bookstoreApi.deleteBook(book.id);
        flash(`"${book.title}" deleted.`);
      }
      setConfirmAction(null);
      setRejectReason('');
      setView('list');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Action failed.');
    }
  };

  const counts = stats.counts || {};

  // Helper to update a book's badge, section, or tags inline from the Topics & Tags section
  const handleInlineUpdate = async (book, patch, successMsg) => {
    setSavingBookId(book.id);
    setError('');
    try {
      const updated = await bookstoreApi.updateBook(book.id, patch);
      setAllBooksForTags((prev) =>
        prev.map((b) => (b.id === book.id ? { ...b, ...updated } : b))
      );
      setBooks((prev) =>
        prev.map((b) => (b.id === book.id ? { ...b, ...updated } : b))
      );
      flash(successMsg || `Updated "${book.title}".`);
    } catch (err) {
      setError(err?.message || 'Failed to update book.');
    } finally {
      setSavingBookId(null);
    }
  };

  const handleAddTopicTag = async (book) => {
    const raw = (newTagInputs[book.id] || '').trim();
    if (!raw) return;
    const incoming = raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const existing = Array.isArray(book.tags) ? book.tags : [];
    const existingLower = new Set(existing.map((t) => String(t).toLowerCase()));
    const nextTags = [...existing];
    for (const t of incoming) {
      if (!existingLower.has(t.toLowerCase())) {
        nextTags.push(t);
        existingLower.add(t.toLowerCase());
      }
    }
    setNewTagInputs((prev) => ({ ...prev, [book.id]: '' }));
    if (nextTags.length === existing.length) return;
    await handleInlineUpdate(book, { tags: nextTags }, `Added tag to "${book.title}".`);
  };

  const handleRemoveTopicTag = async (book, tagToRemove) => {
    const existing = Array.isArray(book.tags) ? book.tags : [];
    const nextTags = existing.filter((t) => t !== tagToRemove);
    await handleInlineUpdate(book, { tags: nextTags }, `Removed "${tagToRemove}" from "${book.title}".`);
  };

  // Discover all unique topics/categories/tags for quick-click search chips
  const discoveredTopics = Array.from(
    new Set(
      allBooksForTags.flatMap((b) => [
        b.category_name,
        ...(Array.isArray(b.tags) ? b.tags : []),
      ]).filter(Boolean)
    )
  ).slice(0, 16);

  const filteredTagBooks = allBooksForTags.filter((book) => {
    const q = tagSearch.trim();
    let matchesSearch = true;
    if (q) {
      const normalize = (v) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ');
      const compact = (v) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const fields = [
        book.title,
        book.author,
        book.category_name,
        book.status,
        book.is_free ? 'free' : String(book.price || ''),
        book.created_at ? new Date(book.created_at).toLocaleDateString('en-US') : '',
        book.badge,
        book.section,
        book.description,
        ...(Array.isArray(book.tags) ? book.tags : []),
      ];
      const haystack = fields.map(normalize).join(' ') + ' ' + fields.map(compact).join(' ');
      const words = normalize(q).split(/\s+/).filter(Boolean);
      matchesSearch = words.every((w) => haystack.includes(w));
    }

    const matchesBadge =
      badgeFilter === 'ALL'
        ? true
        : badgeFilter === 'NONE'
        ? !book.badge
        : book.badge === badgeFilter;

    return matchesSearch && matchesBadge;
  });

  return (
    <div>
      {/* Page Header */}
      <div className="flex items-end justify-between gap-5 mb-6 flex-wrap">
        <div className="flex items-center gap-3">
          {view !== 'list' && view !== 'tags' ? (
            <button
              type="button"
              onClick={() => setView('list')}
              className="p-2 rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] transition-colors"
            >
              <ArrowLeft className="w-4 h-4 text-[#0A0A0A]" />
            </button>
          ) : (
            onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] transition-colors"
              >
                <ArrowLeft className="w-4 h-4 text-[#0A0A0A]" />
              </button>
            )
          )}
          <div>
            <h1 className="text-[34px] font-semibold tracking-[-0.03em] leading-[1.15] text-[#0A0A0A]">
              {view === 'form'
                ? editingBook
                  ? 'Edit book'
                  : 'Add new book'
                : view === 'review'
                ? 'Review book'
                : view === 'tags'
                ? 'Topics and tags'
                : 'Book management'}
            </h1>
          </div>
        </div>

        {(view === 'list' || view === 'tags') && (
          <button
            type="button"
            onClick={openAddForm}
            className="inline-flex items-center justify-center bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium px-4 py-[9px] rounded-[6px] transition-opacity"
          >
            Add new book
          </button>
        )}
      </div>

      {/* Section Tabs */}
      {(view === 'list' || view === 'tags') && (
        <div className="flex items-center gap-7 border-b border-[#DEDEDE] mb-6">
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              setView('list');
            }}
            className={`py-2.5 text-[15px] border-b-2 -mb-px transition-colors ${
              view === 'list'
                ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A] font-medium'
            }`}
          >
            All books
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              setView('tags');
            }}
            className={`py-2.5 text-[15px] border-b-2 -mb-px transition-colors ${
              view === 'tags'
                ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A] font-medium'
            }`}
          >
            Topics and tags
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 p-3 mb-5 rounded-[6px] bg-white border border-[#0A0A0A] text-[#0A0A0A] text-[13px]">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 p-3 mb-5 rounded-[6px] bg-white border border-[#DEDEDE] text-[#0A0A0A] text-[13px]">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* LIST VIEW */}
      {view === 'list' && (
        <>
          {/* Single 5-Column Stats Panel */}
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 overflow-hidden mb-5">
            {[
              { label: 'Total books', value: counts.total || 0 },
              { label: 'Published', value: counts.published || 0 },
              { label: 'Pending review', value: counts.pending_review || 0 },
              { label: 'Drafts', value: counts.draft || 0 },
              { label: 'Rejected', value: counts.rejected || 0 },
            ].map((card, idx) => (
              <div
                key={card.label}
                className={`px-5 py-[18px] border-b lg:border-b-0 border-[#DEDEDE] ${
                  idx < 4 ? 'lg:border-r lg:border-[#DEDEDE]' : ''
                }`}
              >
                <p className="text-[13px] text-[#5C5C5C] mb-1.5">{card.label}</p>
                <p className="text-[30px] font-semibold tracking-[-0.02em] leading-[1.1] text-[#0A0A0A] tabular-nums">
                  {card.value}
                </p>
              </div>
            ))}
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5 mb-4">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setConfirmDeleteId(null);
              }}
              placeholder="Search by title or author"
              aria-label="Search books"
              className="flex-1 min-w-[220px] px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            >
              <option value="ALL">All statuses</option>
              <option value="PUBLISHED">Published</option>
              <option value="PENDING_REVIEW">Pending</option>
              <option value="DRAFT">Draft</option>
              <option value="REJECTED">Rejected</option>
              <option value="UNPUBLISHED">Hidden</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
              className="px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            >
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.slug}>{c.name}</option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort books"
              className="px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
            </select>
          </div>

          {/* Books Table Panel */}
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead>
                  <tr className="border-b border-[#DEDEDE] text-[13px] font-medium text-[#5C5C5C]">
                    <th className="py-[13px] px-4 font-medium">Book</th>
                    <th className="py-[13px] px-4 font-medium">Category</th>
                    <th className="py-[13px] px-4 font-medium">Price</th>
                    <th className="py-[13px] px-4 font-medium">Status</th>
                    <th className="py-[13px] px-4 font-medium">Uploaded</th>
                    <th className="py-[13px] px-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DEDEDE] text-[14px]">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-9 px-5 text-center text-[#5C5C5C]">
                        Loading books...
                      </td>
                    </tr>
                  ) : books.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-9 px-5 text-center text-[#5C5C5C]">
                        No books match your search.
                      </td>
                    </tr>
                  ) : (
                    books.map((book) => (
                      <tr key={book.id}>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-[54px] rounded-[4px] bg-[#EBEBEB] border border-[#DEDEDE] overflow-hidden flex-shrink-0">
                              {book.cover_url && (
                                <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-[#0A0A0A] truncate max-w-[220px]">{book.title}</p>
                              <p className="text-[13px] text-[#5C5C5C]">{book.author}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-[#0A0A0A]">{book.category_name}</td>
                        <td className="py-3.5 px-4 text-[#0A0A0A]">
                          {book.is_free ? 'Free' : `₹${Number(book.price).toFixed(2)}`}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className={getStatusTextClass(book.status)}>
                            {STATUS_LABELS[book.status] || book.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-[#5C5C5C] tabular-nums">
                          {book.created_at ? new Date(book.created_at).toLocaleDateString('en-US') : '-'}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-3.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                openReview(book);
                              }}
                              className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                openEditForm(book);
                              }}
                              className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmDeleteId(null);
                                try {
                                  if (book.status === 'PUBLISHED') {
                                    await bookstoreApi.unpublishBook(book.id);
                                    flash(`"${book.title}" hidden.`);
                                  } else {
                                    await bookstoreApi.publishBook(book.id);
                                    flash(`"${book.title}" published.`);
                                  }
                                  loadData();
                                } catch (err) {
                                  setError(err?.message || 'Could not update status.');
                                }
                              }}
                              className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                            >
                              {book.status === 'PUBLISHED' ? 'Hide' : 'Unhide'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (confirmDeleteId !== book.id) {
                                  setConfirmDeleteId(book.id);
                                  return;
                                }
                                setConfirmDeleteId(null);
                                try {
                                  await bookstoreApi.deleteBook(book.id);
                                  flash(`"${book.title}" deleted.`);
                                  loadData();
                                } catch (err) {
                                  setError(err?.message || 'Could not delete book.');
                                }
                              }}
                              className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                            >
                              {confirmDeleteId === book.id ? 'Confirm delete' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Activity Panel */}
          {stats.recent_activity?.length > 0 && (
            <div className="bg-white border border-[#DEDEDE] rounded-[10px] mt-6">
              <h2 className="px-5 py-4 text-[16px] font-semibold text-[#0A0A0A] border-b border-[#DEDEDE]">
                Recent activity
              </h2>
              <div className="divide-y divide-[#DEDEDE]">
                {stats.recent_activity.slice(0, 8).map((act) => (
                  <div key={act.id} className="flex items-center justify-between gap-4 px-5 py-[13px] text-[14px] flex-wrap">
                    <span className="text-[#0A0A0A]">
                      <strong className="font-semibold">{act.book_title}</strong>{' '}
                      {ACTIVITY_LABELS[act.action] || act.action.replaceAll('_', ' ')}
                    </span>
                    <span className="text-[13px] text-[#5C5C5C] tabular-nums">
                      {new Date(act.created_at).toLocaleString('en-US', {
                        month: 'numeric',
                        day: 'numeric',
                        year: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* TOPICS & TAGS MANAGER VIEW */}
      {view === 'tags' && (
        <div>
          {/* Topic Search & Badge Filter */}
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5 mb-4">
            <input
              type="text"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              placeholder="Search by topic, tag, category, title or author"
              aria-label="Search books in topics and tags"
              className="flex-1 min-w-[220px] px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            />
            <select
              value={badgeFilter}
              onChange={(e) => setBadgeFilter(e.target.value)}
              aria-label="Filter by display badge"
              className="px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
            >
              <option value="ALL">All badges</option>
              {BADGE_OPTIONS.map((b) => (
                <option key={b.value || 'none'} value={b.value || 'NONE'}>
                  {b.label}
                </option>
              ))}
            </select>
          </div>

          {discoveredTopics.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-[13px] mb-4">
              <span className="text-[#5C5C5C]">Quick topics</span>
              {discoveredTopics.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => setTagSearch(topic)}
                  className="text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                >
                  {topic}
                </button>
              ))}
              {tagSearch.trim() && (
                <button
                  type="button"
                  onClick={() => setTagSearch('')}
                  className="text-[#5C5C5C] underline underline-offset-[3px] hover:text-[#0A0A0A]"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {/* Single Topics Panel */}
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] divide-y divide-[#DEDEDE]">
            {loading ? (
              <div className="py-9 px-5 text-center text-[14px] text-[#5C5C5C]">
                Loading books...
              </div>
            ) : filteredTagBooks.length === 0 ? (
              <div className="py-9 px-5 text-center text-[14px] text-[#5C5C5C]">
                No books match your search.
              </div>
            ) : (
              filteredTagBooks.map((book) => {
                const isBusy = savingBookId === book.id;
                const bookTags = Array.isArray(book.tags) ? book.tags : [];
                return (
                  <div
                    key={book.id}
                    className={`grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6 p-5 transition-opacity ${
                      isBusy ? 'opacity-70' : ''
                    }`}
                  >
                    {/* Left: Book Summary */}
                    <div className="flex items-start gap-3.5">
                      <div className="w-14 h-[76px] rounded-[4px] bg-[#EBEBEB] border border-[#DEDEDE] overflow-hidden flex-shrink-0">
                        {book.cover_url && (
                          <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-[14px] text-[#0A0A0A] truncate">{book.title}</p>
                        <p className="text-[13px] text-[#5C5C5C] mt-0.5 truncate">
                          {book.author}, {book.category_name}
                        </p>
                        <p className="text-[13px] mt-1.5">
                          <span className={getStatusTextClass(book.status)}>
                            {STATUS_LABELS[book.status] || book.status}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Right: Display badge, Homepage section, Topic tags */}
                    <div className="flex flex-col gap-4 min-w-0">
                      <div>
                        <span className="block text-[13px] text-[#5C5C5C] mb-2">
                          Display badge
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {BADGE_OPTIONS.map((badgeOption) => {
                            const isSelected = (book.badge || '') === badgeOption.value;
                            return (
                              <button
                                key={badgeOption.value || 'none'}
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleInlineUpdate(
                                    book,
                                    { badge: badgeOption.value },
                                    badgeOption.value
                                      ? `Assigned "${badgeOption.label}" to "${book.title}".`
                                      : `Cleared badge for "${book.title}".`
                                  )
                                }
                                className={`text-[13px] font-medium px-[11px] py-1.5 rounded-[6px] border transition-colors ${
                                  isSelected
                                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                                    : 'bg-white text-[#0A0A0A] border-[#DEDEDE] hover:border-[#0A0A0A]'
                                }`}
                              >
                                {badgeOption.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[13px] text-[#5C5C5C] mb-2">
                            Homepage section
                          </label>
                          <select
                            disabled={isBusy}
                            value={book.section || 'library'}
                            onChange={(e) =>
                              handleInlineUpdate(
                                book,
                                { section: e.target.value },
                                `Moved "${book.title}" to ${e.target.options[e.target.selectedIndex].text}.`
                              )
                            }
                            className="w-full px-3 py-[9px] text-[14px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                          >
                            {SECTION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[13px] text-[#5C5C5C] mb-2">
                            Topic tags
                          </label>
                          <form
                            className="flex gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddTopicTag(book);
                            }}
                          >
                            <input
                              type="text"
                              value={newTagInputs[book.id] || ''}
                              onChange={(e) =>
                                setNewTagInputs((prev) => ({
                                  ...prev,
                                  [book.id]: e.target.value,
                                }))
                              }
                              placeholder="Add a tag"
                              className="flex-1 min-w-0 px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                            />
                            <button
                              type="submit"
                              disabled={isBusy}
                              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[14px] font-medium text-[#0A0A0A]"
                            >
                              Add
                            </button>
                          </form>

                          {bookTags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-2.5">
                              {bookTags.map((t) => (
                                <span
                                  key={t}
                                  className="inline-flex items-center gap-1.5 text-[13px] px-2 py-[3px] rounded-[4px] border border-[#DEDEDE] bg-white text-[#0A0A0A]"
                                >
                                  <span>{t}</span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRemoveTopicTag(book, t)}
                                    className="text-[#5C5C5C] hover:text-[#0A0A0A] leading-none px-0.5"
                                    aria-label={`Remove tag ${t}`}
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ADD / EDIT FORM */}
      {view === 'form' && (
        <div className="bg-white border border-[#DEDEDE] rounded-[10px] p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Book title *</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Subtitle (optional)</label>
              <input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Author *</label>
              <input value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Category *</label>
              <select
                value={form.category_name}
                onChange={(e) => setForm({ ...form, category_name: e.target.value })}
                className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
              >
                {Array.from(new Set([...BOOK_CATEGORIES, form.category_name].filter(Boolean))).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">ISBN (optional)</label>
              <input value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Language</label>
              <input value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Publication date</label>
              <input type="date" value={form.publication_date} onChange={(e) => setForm({ ...form, publication_date: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
            <div>
              <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Number of pages</label>
              <input type="number" min="1" value={form.page_count} onChange={(e) => setForm({ ...form, page_count: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
            </div>
          </div>

          <div>
            <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Description *</label>
            <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
          </div>

          <div>
            <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Tags (comma separated)</label>
            <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="focus, habits, mindfulness" className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
          </div>

          {/* Pricing & Homepage Display */}
          <div className="border-t border-[#DEDEDE] pt-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Display badge</label>
                <select
                  value={form.badge}
                  onChange={(e) => setForm({ ...form, badge: e.target.value })}
                  className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                >
                  {BADGE_OPTIONS.map((b) => (
                    <option key={b.value || 'none'} value={b.value}>{b.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[13px] text-[#5C5C5C] mb-1.5">Homepage section</label>
                <select
                  value={form.section}
                  onChange={(e) => setForm({ ...form, section: e.target.value })}
                  className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                >
                  {SECTION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-[14px] text-[#0A0A0A]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="radio" className="accent-[#0A0A0A]" checked={form.is_free} onChange={() => setForm({ ...form, is_free: true, price: '0', rent_price: '0' })} />
                Free book
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="radio" className="accent-[#0A0A0A]" checked={!form.is_free} onChange={() => setForm({ ...form, is_free: false })} />
                Paid book
              </label>
              <label className="inline-flex items-center gap-2 ml-auto cursor-pointer">
                <input type="checkbox" className="accent-[#0A0A0A]" checked={form.is_featured} onChange={(e) => setForm({ ...form, is_featured: e.target.checked })} />
                Featured in bookstore
              </label>
            </div>
            {!form.is_free && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[13px] text-[#5C5C5C] mb-1">Buy price (₹)</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#5C5C5C] mb-1">Rent price (₹)</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={form.rent_price} onChange={(e) => setForm({ ...form, rent_price: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#5C5C5C] mb-1">Original price (₹)</label>
                  <input type="number" min="0" step="0.01" placeholder="Optional" value={form.original_price} onChange={(e) => setForm({ ...form, original_price: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
                </div>
                <div>
                  <label className="block text-[13px] text-[#5C5C5C] mb-1">Discount (%)</label>
                  <input type="number" min="0" max="100" placeholder="0" value={form.discount_percentage} onChange={(e) => setForm({ ...form, discount_percentage: e.target.value })} className="w-full px-3 py-[9px] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]" />
                </div>
              </div>
            )}
          </div>

          {/* Direct-to-S3 Book Files */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#DEDEDE] pt-5">
            <label
              htmlFor="admin-book-cover-input"
              className="block p-4 rounded-[6px] border border-[#DEDEDE] hover:border-[#0A0A0A] bg-white transition-colors cursor-pointer"
            >
              <p className="text-[13px] text-[#5C5C5C] mb-2">
                Book cover (JPEG, PNG, WebP)
              </p>
              <input
                ref={coverInputRef}
                id="admin-book-cover-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center px-3 py-1.5 rounded-[6px] bg-white border border-[#DEDEDE] text-[13px] font-medium text-[#0A0A0A]">
                  {coverFile ? 'Change cover' : 'Choose cover'}
                </span>
                <span className="text-[13px] text-[#5C5C5C] truncate flex-1">
                  {coverFile
                    ? `${coverFile.name} (${Math.round(coverFile.size / 1024)} KB)${coverProgress > 0 ? ` · ${coverProgress}%` : ''}`
                    : editingBook?.cover_url
                    ? 'Current cover uploaded'
                    : 'No file chosen'}
                </span>
                {coverFile && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCoverFile(null);
                      setCoverProgress(0);
                      if (coverInputRef.current) coverInputRef.current.value = '';
                    }}
                    className="px-1.5 text-[14px] text-[#5C5C5C] hover:text-[#0A0A0A]"
                    aria-label="Remove cover file"
                  >
                    ×
                  </button>
                )}
              </div>
              {coverProgress > 0 && coverProgress < 100 && (
                <div className="mt-2 h-1 w-full bg-[#EBEBEB] overflow-hidden">
                  <div className="h-full bg-[#0A0A0A] transition-all" style={{ width: `${coverProgress}%` }} />
                </div>
              )}
            </label>

            <label
              htmlFor="admin-book-pdf-input"
              className="block p-4 rounded-[6px] border border-[#DEDEDE] hover:border-[#0A0A0A] bg-white transition-colors cursor-pointer"
            >
              <p className="text-[13px] text-[#5C5C5C] mb-2">
                Book PDF
              </p>
              <input
                ref={pdfInputRef}
                id="admin-book-pdf-input"
                type="file"
                accept="application/pdf"
                onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center px-3 py-1.5 rounded-[6px] bg-white border border-[#DEDEDE] text-[13px] font-medium text-[#0A0A0A]">
                  {pdfFile ? 'Change PDF' : 'Choose PDF'}
                </span>
                <span className="text-[13px] text-[#5C5C5C] truncate flex-1">
                  {pdfFile
                    ? `${pdfFile.name} (${(pdfFile.size / (1024 * 1024)).toFixed(2)} MB)${pdfProgress > 0 ? ` · ${pdfProgress}%` : ''}`
                    : editingBook?.pdf_filename
                    ? editingBook.pdf_filename
                    : 'No file chosen'}
                </span>
                {pdfFile && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setPdfFile(null);
                      setPdfProgress(0);
                      if (pdfInputRef.current) pdfInputRef.current.value = '';
                    }}
                    className="px-1.5 text-[14px] text-[#5C5C5C] hover:text-[#0A0A0A]"
                    aria-label="Remove PDF file"
                  >
                    ×
                  </button>
                )}
              </div>
              {pdfProgress > 0 && pdfProgress < 100 && (
                <div className="mt-2 h-1 w-full bg-[#EBEBEB] overflow-hidden">
                  <div className="h-full bg-[#0A0A0A] transition-all" style={{ width: `${pdfProgress}%` }} />
                </div>
              )}
            </label>
          </div>

          {error && (
            <div className="p-3 rounded-[6px] bg-white border border-[#0A0A0A] text-[#0A0A0A] text-[13px]">
              {error}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-[#DEDEDE]">
            <button
              type="button"
              onClick={() => setView('list')}
              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[14px] font-medium text-[#0A0A0A]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveBook('DRAFT')}
              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[14px] font-medium text-[#0A0A0A] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save as draft'}
            </button>
            {editingBook && editingBook.status !== 'DRAFT' ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveBook(editingBook.status)}
                className="px-4 py-[9px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveBook('PENDING_REVIEW')}
                className="px-4 py-[9px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium disabled:opacity-50"
              >
                {saving ? 'Uploading...' : 'Submit for review'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* REVIEW VIEW */}
      {view === 'review' && reviewBook && (
        <div className="bg-white border border-[#DEDEDE] rounded-[10px] p-6 space-y-6">
          <div className="flex flex-col md:flex-row gap-6">
            <div className="w-40 h-56 rounded-[4px] bg-[#EBEBEB] border border-[#DEDEDE] overflow-hidden flex-shrink-0">
              {reviewBook.cover_url && (
                <img src={reviewBook.cover_url} alt={reviewBook.title} className="w-full h-full object-cover" />
              )}
            </div>
            <div className="flex-1 space-y-3">
              <p className="text-[13px]">
                <span className={getStatusTextClass(reviewBook.status)}>
                  {STATUS_LABELS[reviewBook.status] || reviewBook.status}
                </span>
              </p>
              <h2 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0A0A0A]">
                {reviewBook.title}
              </h2>
              <p className="text-[14px] text-[#5C5C5C]">
                {reviewBook.author} · {reviewBook.category_name} · {reviewBook.language}
              </p>
              <p className="text-[14px] text-[#0A0A0A] leading-relaxed">
                {reviewBook.description}
              </p>
              <div className="flex flex-wrap gap-6 text-[13px] text-[#5C5C5C] pt-2">
                <span>
                  Price:{' '}
                  <strong className="font-semibold text-[#0A0A0A]">
                    {reviewBook.is_free ? 'Free' : `₹${Number(reviewBook.price).toFixed(2)}`}
                  </strong>
                </span>
                <span>
                  Pages: <strong className="font-semibold text-[#0A0A0A]">{reviewBook.page_count}</strong>
                </span>
                <span>
                  PDF:{' '}
                  <strong className="font-semibold text-[#0A0A0A]">
                    {reviewBook.pdf_filename || 'Not uploaded'}
                  </strong>
                </span>
              </div>
              {reviewBook.pdf_preview_url && (
                <div className="pt-1">
                  <a
                    href={reviewBook.pdf_preview_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                  >
                    Preview uploaded PDF
                  </a>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-[#DEDEDE] pt-5">
            <button
              type="button"
              onClick={() => setConfirmAction({ type: 'publish', book: reviewBook })}
              className="px-4 py-[9px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium"
            >
              Approve and publish
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction({ type: 'reject', book: reviewBook })}
              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[#0A0A0A] text-[14px] font-medium"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={async () => {
                await bookstoreApi.reviewBook(reviewBook.id, { status: 'CHANGES_REQUESTED' });
                flash('Changes requested.');
                setView('list');
                loadData();
              }}
              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[#0A0A0A] text-[14px] font-medium"
            >
              Request changes
            </button>
            <button
              type="button"
              onClick={async () => {
                await bookstoreApi.reviewBook(reviewBook.id, { status: 'DRAFT' });
                flash('Moved to draft.');
                setView('list');
                loadData();
              }}
              className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[#0A0A0A] text-[14px] font-medium"
            >
              Save as draft
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] max-w-md w-full p-6 space-y-4">
            <h3 className="text-[18px] font-semibold text-[#0A0A0A]">
              Confirm {confirmAction.type}: {confirmAction.book.title}
            </h3>
            {confirmAction.type === 'reject' && (
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter rejection reason"
                className="w-full px-3 py-[9px] text-[14px] rounded-[6px] border border-[#DEDEDE] focus:outline-none focus:border-[#0A0A0A]"
              />
            )}
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmAction(null);
                  setRejectReason('');
                }}
                className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[14px] font-medium text-[#0A0A0A]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmedAction}
                className="px-4 py-[9px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
