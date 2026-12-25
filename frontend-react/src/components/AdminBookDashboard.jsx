import React, { useState, useEffect, useCallback } from 'react';
import {
  BookOpen,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  FileText,
  Trash2,
  Edit3,
  Eye,
  EyeOff,
  Star,
  Upload,
  ArrowLeft,
  AlertCircle,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { bookstoreApi } from '../utils/bookstoreApi';
import { BOOK_CATEGORIES } from '../data/libraryBooksData';

const STATUS_STYLES = {
  PUBLISHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PENDING_REVIEW: 'bg-amber-50 text-amber-700 border-amber-200',
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-200',
  CHANGES_REQUESTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  UNPUBLISHED: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

const BADGE_OPTIONS = [
  '',
  'TRENDING',
  'MOST POPULAR',
  "EDITOR'S PICK",
  'FICTION FAVOURITE',
  'READER CHOICE',
  'MINDFUL PICK',
  'WELLBEING',
];

const EMPTY_FORM = {
  title: '',
  subtitle: '',
  author: '',
  description: '',
  category_name: 'Fiction',
  isbn: '',
  language: 'English',
  publication_date: '',
  page_count: 1,
  tags: '',
  is_free: true,
  price: '0',
  rent_price: '0',
  original_price: '',
  discount_percentage: 0,
  badge: 'TRENDING',
  section: 'trending',
  is_featured: false,
  status: 'DRAFT',
};

const SECTION_OPTIONS = [
  { value: 'trending', label: 'Trending (Find your next favourite)' },
  { value: 'most_read', label: 'Most Read' },
  { value: 'free_classics', label: 'Free Classics' },
  { value: 'library', label: 'My Library Only' },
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

  const [confirmAction, setConfirmAction] = useState(null); // { type: 'publish'|'reject'|'delete', book }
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
    setEditingBook(null);
    setForm(EMPTY_FORM);
    setCoverFile(null);
    setPdfFile(null);
    setCoverProgress(0);
    setPdfProgress(0);
    setView('form');
  };

  const openEditForm = (book) => {
    setEditingBook(book);
    setForm({
      title: book.title || '',
      subtitle: book.subtitle || '',
      author: book.author || '',
      description: book.description || '',
      category_name: book.category_name || 'Self-Help',
      isbn: book.isbn || '',
      language: book.language || 'English',
      publication_date: book.publication_date || '',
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
    const q = tagSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (book.title || '').toLowerCase().includes(q) ||
      (book.author || '').toLowerCase().includes(q) ||
      (book.category_name || '').toLowerCase().includes(q) ||
      (book.badge || '').toLowerCase().includes(q) ||
      (book.section || '').toLowerCase().includes(q) ||
      (book.description || '').toLowerCase().includes(q) ||
      (Array.isArray(book.tags) && book.tags.some((t) => String(t).toLowerCase().includes(q)));

    const matchesBadge =
      badgeFilter === 'ALL'
        ? true
        : badgeFilter === 'NONE'
        ? !book.badge
        : book.badge === badgeFilter;

    return matchesSearch && matchesBadge;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {view !== 'list' && view !== 'tags' ? (
            <button
              type="button"
              onClick={() => setView('list')}
              className="p-2 rounded-xl border border-[#E5E5EA] hover:bg-[#F5F5FA] transition-colors"
            >
              <ArrowLeft className="w-4 h-4 text-[#141416]" />
            </button>
          ) : (
            onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 rounded-xl border border-[#E5E5EA] hover:bg-[#F5F5FA] transition-colors"
              >
                <ArrowLeft className="w-4 h-4 text-[#141416]" />
              </button>
            )
          )}
          <div>
            <h1 className="text-2xl font-extrabold text-[#141416] tracking-tight">
              {view === 'form'
                ? editingBook
                  ? 'Edit Book'
                  : 'Add New Book'
                : view === 'review'
                ? 'Review Book'
                : view === 'tags'
                ? 'Topics & Tags Manager'
                : 'Admin Book Management'}
            </h1>
            <p className="text-xs sm:text-sm text-[#64606E]">
              {view === 'tags'
                ? 'Search books by topic, category, or title and assign homepage badges, sections, and topic tags.'
                : 'Upload, review, approve, and publish books straight to the NeuroReader Bookstore.'}
            </p>
          </div>
        </div>

        {(view === 'list' || view === 'tags') && (
          <button
            type="button"
            onClick={openAddForm}
            className="inline-flex items-center gap-2 bg-[#4B3AE8] hover:bg-[#3B2CD1] text-white text-sm font-semibold px-5 py-2.5 rounded-full transition-colors self-start"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Book</span>
          </button>
        )}
      </div>

      {/* Section Tabs */}
      {(view === 'list' || view === 'tags') && (
        <div className="flex items-center gap-2 border-b border-[#E5E5EA]">
          <button
            type="button"
            onClick={() => setView('list')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors -mb-px ${
              view === 'list'
                ? 'border-[#4B3AE8] text-[#4B3AE8]'
                : 'border-transparent text-[#64606E] hover:text-[#141416]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>All Books</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#EFEBFD] text-[#4B3AE8]">
              {counts.total || 0}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setView('tags')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors -mb-px ${
              view === 'tags'
                ? 'border-[#4B3AE8] text-[#4B3AE8]'
                : 'border-transparent text-[#64606E] hover:text-[#141416]'
            }`}
          >
            <Tag className="w-4 h-4" />
            <span>Topics & Tags</span>
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* LIST VIEW */}
      {view === 'list' && (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            {[
              { label: 'Total Books', value: counts.total || 0, icon: BookOpen, color: 'text-[#4B3AE8]' },
              { label: 'Published', value: counts.published || 0, icon: CheckCircle2, color: 'text-emerald-600' },
              { label: 'Pending Review', value: counts.pending_review || 0, icon: Clock, color: 'text-amber-600' },
              { label: 'Drafts', value: counts.draft || 0, icon: FileText, color: 'text-slate-600' },
              { label: 'Rejected', value: counts.rejected || 0, icon: XCircle, color: 'text-rose-600' },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.label} className="bg-white border border-[#E5E5EA] rounded-2xl p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-medium text-[#64606E]">{card.label}</span>
                    <Icon className={`w-4 h-4 ${card.color}`} />
                  </div>
                  <p className="text-2xl font-extrabold text-[#141416] tabular-nums">{card.value}</p>
                </div>
              );
            })}
          </div>

          {/* Search & Filters */}
          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#736E7D] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by title or author..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-[#E5E5EA] focus:outline-none focus:border-[#4B3AE8]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="PUBLISHED">Published</option>
              <option value="PENDING_REVIEW">Pending Review</option>
              <option value="DRAFT">Draft</option>
              <option value="CHANGES_REQUESTED">Changes Requested</option>
              <option value="UNPUBLISHED">Hidden (Unpublished)</option>
              <option value="REJECTED">Rejected</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.slug}>{c.name}</option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="title">Title (A-Z)</option>
            </select>
          </div>

          {/* Books Table */}
          <div className="bg-white border border-[#E5E5EA] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#ECECF2] bg-[#FAFAFC] text-[11px] font-bold uppercase tracking-wider text-[#64606E]">
                    <th className="py-3 px-4">Book</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Price</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Uploaded</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECECF2] text-sm">
                  {loading ? (
                    <tr><td colSpan={6} className="py-10 text-center text-[#64606E]">Loading books...</td></tr>
                  ) : books.length === 0 ? (
                    <tr><td colSpan={6} className="py-10 text-center text-[#64606E]">No books found. Click &ldquo;Add New Book&rdquo; to upload one.</td></tr>
                  ) : (
                    books.map((book) => (
                      <tr key={book.id} className="hover:bg-[#FAFAFC]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-14 rounded-lg bg-[#EFEBFD] overflow-hidden flex items-center justify-center flex-shrink-0">
                              {book.cover_url ? (
                                <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover" />
                              ) : (
                                <BookOpen className="w-4 h-4 text-[#4B3AE8]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-[#141416] truncate max-w-[220px]">{book.title}</p>
                              <p className="text-xs text-[#64606E]">{book.author}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#52525B]">{book.category_name}</td>
                        <td className="py-3 px-4 text-xs font-semibold text-[#141416]">
                          {book.is_free ? 'Free' : `₹${Number(book.price).toFixed(2)}`}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`inline-flex px-2.5 py-0.5 text-[11px] font-semibold rounded-full border ${STATUS_STYLES[book.status] || STATUS_STYLES.DRAFT}`}>
                            {book.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#64606E]">
                          {book.created_at ? new Date(book.created_at).toLocaleDateString() : '-'}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              title={book.is_featured ? 'Remove from Featured' : 'Mark as Featured'}
                              onClick={async () => {
                                try {
                                  await bookstoreApi.updateBook(book.id, { is_featured: !book.is_featured });
                                  flash(book.is_featured ? 'Removed from Featured.' : 'Marked as Featured.');
                                  loadData();
                                } catch (err) {
                                  setError(err?.message || 'Could not update featured state.');
                                }
                              }}
                              className={`p-1.5 rounded-lg hover:bg-amber-50 ${book.is_featured ? 'text-amber-500' : 'text-neutral-400'}`}
                            >
                              <Star className={`w-4 h-4 ${book.is_featured ? 'fill-amber-400' : ''}`} />
                            </button>
                            <button type="button" title="Review" onClick={() => openReview(book)} className="p-1.5 rounded-lg hover:bg-[#EFEBFD] text-[#4B3AE8]"><Eye className="w-4 h-4" /></button>
                            <button type="button" title="Edit" onClick={() => openEditForm(book)} className="p-1.5 rounded-lg hover:bg-[#F4F4F5] text-[#52525B]"><Edit3 className="w-4 h-4" /></button>
                            {book.status !== 'PUBLISHED' ? (
                              <button type="button" title={book.status === 'UNPUBLISHED' ? 'Unhide (Publish)' : 'Publish'} onClick={() => setConfirmAction({ type: 'publish', book })} className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-600"><CheckCircle2 className="w-4 h-4" /></button>
                            ) : (
                              <button type="button" title="Hide (Unpublish)" onClick={() => setConfirmAction({ type: 'unpublish', book })} className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-600"><EyeOff className="w-4 h-4" /></button>
                            )}
                            <button type="button" title="Delete" onClick={() => setConfirmAction({ type: 'delete', book })} className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600"><Trash2 className="w-4 h-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Activity */}
          {stats.recent_activity?.length > 0 && (
            <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5">
              <h2 className="text-sm font-bold text-[#141416] mb-3 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#4B3AE8]" /> Recent Activity
              </h2>
              <div className="space-y-2">
                {stats.recent_activity.slice(0, 8).map((act) => (
                  <div key={act.id} className="flex items-center justify-between text-xs py-1.5 border-b border-[#F4F4F6] last:border-0">
                    <span>
                      <strong className="text-[#141416]">{act.book_title}</strong> —{' '}
                      <span className="text-[#64606E]">{act.action.replaceAll('_', ' ')}</span>
                    </span>
                    <span className="text-[#8E8A98]">{new Date(act.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* TOPICS & TAGS MANAGER VIEW */}
      {view === 'tags' && (
        <div className="space-y-4">
          {/* Topic Search & Badge Filter */}
          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#736E7D] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={tagSearch}
                  onChange={(e) => setTagSearch(e.target.value)}
                  placeholder="Search by topic, tag, category, title, or author..."
                  className="w-full pl-9 pr-9 py-2.5 text-sm rounded-xl border border-[#E5E5EA] focus:outline-none focus:border-[#4B3AE8]"
                />
                {tagSearch && (
                  <button
                    type="button"
                    onClick={() => setTagSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#736E7D] hover:text-[#141416]"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <select
                value={badgeFilter}
                onChange={(e) => setBadgeFilter(e.target.value)}
                className="px-3.5 py-2.5 text-sm rounded-xl border border-[#E5E5EA] bg-white"
              >
                <option value="ALL">All Display Badges</option>
                <option value="NONE">No Badge Assigned</option>
                {BADGE_OPTIONS.filter(Boolean).map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            {discoveredTopics.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#64606E] mr-1">Quick topics:</span>
                {discoveredTopics.map((topic) => {
                  const active = tagSearch.toLowerCase() === topic.toLowerCase();
                  return (
                    <button
                      key={topic}
                      type="button"
                      onClick={() => setTagSearch(active ? '' : topic)}
                      className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                        active
                          ? 'bg-[#4B3AE8] text-white border-[#4B3AE8]'
                          : 'bg-[#FAFAFC] text-[#52525B] border-[#E5E5EA] hover:border-[#4B3AE8]/50 hover:text-[#4B3AE8]'
                      }`}
                    >
                      {topic}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Matching Books Tagging Cards */}
          {loading ? (
            <div className="bg-white border border-[#E5E5EA] rounded-2xl p-10 text-center text-sm text-[#64606E]">
              Loading books...
            </div>
          ) : filteredTagBooks.length === 0 ? (
            <div className="bg-white border border-[#E5E5EA] rounded-2xl p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-[#141416]">No matching books found</p>
              <p className="text-xs text-[#64606E]">
                Try a different topic, title, author, or clear the badge filter.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTagBooks.map((book) => {
                const isBusy = savingBookId === book.id;
                const bookTags = Array.isArray(book.tags) ? book.tags : [];
                return (
                  <div
                    key={book.id}
                    className={`bg-white border border-[#E5E5EA] rounded-2xl p-4 sm:p-5 transition-opacity ${
                      isBusy ? 'opacity-70' : ''
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start gap-4">
                      {/* Book Summary */}
                      <div className="flex items-start gap-3 lg:w-72 flex-shrink-0">
                        <div className="w-12 h-16 rounded-lg bg-[#EFEBFD] overflow-hidden flex items-center justify-center flex-shrink-0">
                          {book.cover_url ? (
                            <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover" />
                          ) : (
                            <BookOpen className="w-5 h-5 text-[#4B3AE8]" />
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className="font-bold text-sm text-[#141416] truncate">{book.title}</p>
                          <p className="text-xs text-[#64606E] truncate">{book.author} • {book.category_name}</p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className={`inline-flex px-2 py-0.5 text-[10px] font-bold rounded-full border ${STATUS_STYLES[book.status] || STATUS_STYLES.DRAFT}`}>
                              {book.status.replace('_', ' ')}
                            </span>
                            {book.status !== 'PUBLISHED' && (
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'publish', book })}
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Publish
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Controls: Badge, Section, Topic Tags */}
                      <div className="flex-1 space-y-3 min-w-0">
                        {/* Display Badge Chips */}
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-[#64606E] mb-1.5">
                            Assign Display Badge
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {BADGE_OPTIONS.map((badgeOption) => {
                              const isSelected = (book.badge || '') === badgeOption;
                              return (
                                <button
                                  key={badgeOption || 'none'}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleInlineUpdate(
                                      book,
                                      { badge: badgeOption },
                                      badgeOption
                                        ? `Assigned "${badgeOption}" to "${book.title}".`
                                        : `Cleared badge for "${book.title}".`
                                    )
                                  }
                                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                                    isSelected
                                      ? 'bg-[#141416] text-white border-[#141416]'
                                      : 'bg-white text-[#52525B] border-[#E5E5EA] hover:border-[#4B3AE8] hover:text-[#4B3AE8]'
                                  }`}
                                >
                                  {badgeOption || 'None'}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Section & Topic Tags Row */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#64606E] mb-1">
                              Homepage Section
                            </label>
                            <select
                              disabled={isBusy}
                              value={book.section || 'trending'}
                              onChange={(e) =>
                                handleInlineUpdate(
                                  book,
                                  { section: e.target.value },
                                  `Moved "${book.title}" to ${e.target.options[e.target.selectedIndex].text}.`
                                )
                              }
                              className="w-full px-3 py-1.5 text-xs font-medium rounded-xl border border-[#E5E5EA] bg-white"
                            >
                              {SECTION_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#64606E] mb-1">
                              Topic Tags
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {bookTags.map((t) => (
                                <span
                                  key={t}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EFEBFD] text-[#4B3AE8]"
                                >
                                  <span>{t}</span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRemoveTopicTag(book, t)}
                                    className="hover:text-rose-600"
                                    aria-label={`Remove tag ${t}`}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                              <form
                                className="inline-flex items-center gap-1 flex-1 min-w-[140px]"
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
                                  placeholder="Add tag (Enter)..."
                                  className="w-full px-2.5 py-1 text-xs rounded-lg border border-[#E5E5EA] focus:outline-none focus:border-[#4B3AE8]"
                                />
                                <button
                                  type="submit"
                                  disabled={isBusy || !(newTagInputs[book.id] || '').trim()}
                                  className="px-2.5 py-1 rounded-lg bg-[#4B3AE8] hover:bg-[#3B2CD1] disabled:opacity-40 text-white text-xs font-semibold"
                                >
                                  Add
                                </button>
                              </form>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT FORM */}
      {view === 'form' && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Book Title *</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Subtitle (optional)</label>
              <input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Author *</label>
              <input value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Category *</label>
              <select
                value={form.category_name}
                onChange={(e) => setForm({ ...form, category_name: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white focus:outline-none focus:border-[#4B3AE8]"
              >
                {Array.from(new Set([...BOOK_CATEGORIES, form.category_name].filter(Boolean))).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">ISBN (optional)</label>
              <input value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Language</label>
              <input value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Publication Date</label>
              <input type="date" value={form.publication_date} onChange={(e) => setForm({ ...form, publication_date: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141416] mb-1">Number of Pages</label>
              <input type="number" min="1" value={form.page_count} onChange={(e) => setForm({ ...form, page_count: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141416] mb-1">Description *</label>
            <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141416] mb-1">Tags (comma separated)</label>
            <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="focus, habits, mindfulness" className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
          </div>

          {/* Pricing & Homepage Display */}
          <div className="border-t border-[#ECECF2] pt-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#141416] mb-1">Display Badge (Card Label)</label>
                <select
                  value={form.badge}
                  onChange={(e) => setForm({ ...form, badge: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white"
                >
                  {BADGE_OPTIONS.map((b) => (
                    <option key={b || 'none'} value={b}>{b || 'None (Use Category)'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#141416] mb-1">Homepage Section</label>
                <select
                  value={form.section}
                  onChange={(e) => setForm({ ...form, section: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA] bg-white"
                >
                  <option value="trending">Trending (Find your next favourite)</option>
                  <option value="most_read">Most Read</option>
                  <option value="free_classics">Free Classics</option>
                  <option value="library">My Library Only</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-sm font-medium">
                <input type="radio" checked={form.is_free} onChange={() => setForm({ ...form, is_free: true, price: '0', rent_price: '0' })} />
                Free Book
              </label>
              <label className="inline-flex items-center gap-2 text-sm font-medium">
                <input type="radio" checked={!form.is_free} onChange={() => setForm({ ...form, is_free: false })} />
                Paid Book
              </label>
              <label className="inline-flex items-center gap-2 text-sm font-medium ml-auto">
                <input type="checkbox" checked={form.is_featured} onChange={(e) => setForm({ ...form, is_featured: e.target.checked })} />
                Featured in Bookstore
              </label>
            </div>
            {!form.is_free && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <input type="number" step="0.01" placeholder="Buy Price (₹)" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
                <input type="number" step="0.01" placeholder="Rent Price (₹)" value={form.rent_price} onChange={(e) => setForm({ ...form, rent_price: e.target.value })} className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
                <input type="number" step="0.01" placeholder="Original Price" value={form.original_price} onChange={(e) => setForm({ ...form, original_price: e.target.value })} className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
                <input type="number" min="0" max="100" placeholder="Discount %" value={form.discount_percentage} onChange={(e) => setForm({ ...form, discount_percentage: e.target.value })} className="px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]" />
              </div>
            )}
          </div>

          {/* Direct-to-S3 Book Files */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#ECECF2] pt-4">
            <label
              htmlFor="admin-book-cover-input"
              className="block p-4 rounded-xl border-2 border-dashed border-[#D0CEE2] hover:border-[#4B3AE8] bg-[#FAFAFC] hover:bg-[#F5F3FF]/50 transition-colors cursor-pointer"
            >
              <p className="text-xs font-bold text-[#141416] mb-2 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-[#4B3AE8]" /> Book Cover (JPEG/PNG/WebP)
              </p>
              <input
                id="admin-book-cover-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#D0CEE2] text-xs font-semibold text-[#141416] shadow-sm">
                  {coverFile ? 'Change Cover' : 'Choose Cover'}
                </span>
                <span className="text-xs text-[#64606E] truncate flex-1">
                  {coverFile
                    ? `${coverFile.name} (${Math.round(coverFile.size / 1024)} KB)${coverProgress > 0 ? ` • ${coverProgress}%` : ''}`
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
                    }}
                    className="p-1 rounded-md text-[#64606E] hover:text-rose-600 hover:bg-rose-50"
                    aria-label="Remove cover file"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {coverProgress > 0 && coverProgress < 100 && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-[#E5E5EA] overflow-hidden">
                  <div className="h-full bg-[#4B3AE8] transition-all" style={{ width: `${coverProgress}%` }} />
                </div>
              )}
            </label>

            <label
              htmlFor="admin-book-pdf-input"
              className="block p-4 rounded-xl border-2 border-dashed border-[#D0CEE2] hover:border-[#4B3AE8] bg-[#FAFAFC] hover:bg-[#F5F3FF]/50 transition-colors cursor-pointer"
            >
              <p className="text-xs font-bold text-[#141416] mb-2 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-[#4B3AE8]" /> Book PDF
              </p>
              <input
                id="admin-book-pdf-input"
                type="file"
                accept="application/pdf"
                onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#D0CEE2] text-xs font-semibold text-[#141416] shadow-sm">
                  {pdfFile ? 'Change PDF' : 'Choose PDF'}
                </span>
                <span className="text-xs text-[#64606E] truncate flex-1">
                  {pdfFile
                    ? `${pdfFile.name} (${(pdfFile.size / (1024 * 1024)).toFixed(2)} MB)${pdfProgress > 0 ? ` • ${pdfProgress}%` : ''}`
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
                    }}
                    className="p-1 rounded-md text-[#64606E] hover:text-rose-600 hover:bg-rose-50"
                    aria-label="Remove PDF file"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {pdfProgress > 0 && pdfProgress < 100 && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-[#E5E5EA] overflow-hidden">
                  <div className="h-full bg-[#4B3AE8] transition-all" style={{ width: `${pdfProgress}%` }} />
                </div>
              )}
            </label>
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button type="button" disabled={saving} onClick={() => handleSaveBook('DRAFT')} className="px-5 py-2.5 rounded-full border border-[#E5E5EA] text-sm font-semibold hover:bg-[#F5F5FA] disabled:opacity-60 cursor-pointer">
              {saving ? 'Saving...' : 'Save as Draft'}
            </button>
            <button type="button" disabled={saving} onClick={() => handleSaveBook('PENDING_REVIEW')} className="px-5 py-2.5 rounded-full bg-[#4B3AE8] hover:bg-[#3B2CD1] text-white text-sm font-semibold disabled:opacity-60 cursor-pointer">
              {saving ? 'Uploading...' : 'Submit for Review'}
            </button>
          </div>
        </div>
      )}

      {/* REVIEW VIEW */}
      {view === 'review' && reviewBook && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 space-y-6">
          <div className="flex flex-col md:flex-row gap-6">
            <div className="w-44 h-64 rounded-2xl bg-[#EFEBFD] overflow-hidden flex items-center justify-center flex-shrink-0">
              {reviewBook.cover_url ? (
                <img src={reviewBook.cover_url} alt={reviewBook.title} className="w-full h-full object-cover" />
              ) : (
                <BookOpen className="w-10 h-10 text-[#4B3AE8]" />
              )}
            </div>
            <div className="flex-1 space-y-3">
              <span className={`inline-flex px-2.5 py-0.5 text-xs font-semibold rounded-full border ${STATUS_STYLES[reviewBook.status] || STATUS_STYLES.DRAFT}`}>
                {reviewBook.status.replace('_', ' ')}
              </span>
              <h2 className="text-2xl font-extrabold text-[#141416]">{reviewBook.title}</h2>
              <p className="text-sm text-[#64606E]">by <strong>{reviewBook.author}</strong> • {reviewBook.category_name} • {reviewBook.language}</p>
              <p className="text-sm text-[#3F3F46] leading-relaxed">{reviewBook.description}</p>
              <div className="flex flex-wrap gap-4 text-xs text-[#64606E] pt-2">
                <span>Price: <strong className="text-[#141416]">{reviewBook.is_free ? 'Free' : `₹${Number(reviewBook.price).toFixed(2)}`}</strong></span>
                <span>Pages: <strong className="text-[#141416]">{reviewBook.page_count}</strong></span>
                <span>PDF: <strong className="text-[#141416]">{reviewBook.pdf_filename || 'Not uploaded'}</strong></span>
              </div>
              {reviewBook.pdf_preview_url && (
                <a href={reviewBook.pdf_preview_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B3AE8] hover:underline">
                  <Eye className="w-3.5 h-3.5" /> Preview Uploaded PDF
                </a>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-3 border-t border-[#ECECF2] pt-4">
            <button type="button" onClick={() => setConfirmAction({ type: 'publish', book: reviewBook })} className="px-5 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold">
              Approve & Publish
            </button>
            <button type="button" onClick={() => setConfirmAction({ type: 'reject', book: reviewBook })} className="px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold">
              Reject
            </button>
            <button type="button" onClick={async () => { await bookstoreApi.reviewBook(reviewBook.id, { status: 'CHANGES_REQUESTED' }); flash('Changes requested.'); setView('list'); loadData(); }} className="px-5 py-2.5 rounded-full border border-[#E5E5EA] text-sm font-semibold hover:bg-[#F5F5FA]">
              Request Changes
            </button>
            <button type="button" onClick={async () => { await bookstoreApi.reviewBook(reviewBook.id, { status: 'DRAFT' }); flash('Moved to Draft.'); setView('list'); loadData(); }} className="px-5 py-2.5 rounded-full border border-[#E5E5EA] text-sm font-semibold hover:bg-[#F5F5FA]">
              Save as Draft
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-[#141416] capitalize">
              Confirm {confirmAction.type}: {confirmAction.book.title}
            </h3>
            {confirmAction.type === 'reject' && (
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter rejection reason..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#E5E5EA]"
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setConfirmAction(null); setRejectReason(''); }} className="px-4 py-2 rounded-full border border-[#E5E5EA] text-sm font-medium">Cancel</button>
              <button type="button" onClick={handleConfirmedAction} className="px-4 py-2 rounded-full bg-[#141416] text-white text-sm font-semibold">Confirm</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
