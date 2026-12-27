import React, { useState, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Download,
  Highlighter,
  MoreHorizontal,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { curatedBooks, readingHistory } from '../data/booksData';
import { libraryBooks } from '../data/libraryBooksData';
import { INITIAL_HIGHLIGHTS } from '../data/userCollections';

export default function HighlightsSection({
  onOpenReader,
  highlights: externalHighlights,
  setHighlights: setExternalHighlights,
  onBackToProfile,
}) {
  const [internalHighlights, setInternalHighlights] = useState(INITIAL_HIGHLIGHTS);
  const highlights = externalHighlights ?? internalHighlights;
  const setHighlights = setExternalHighlights ?? setInternalHighlights;

  const [selectedBook, setSelectedBook] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [activeMenuId, setActiveMenuId] = useState(null);
  const [lastDeleted, setLastDeleted] = useState(null);
  const [exportNotice, setExportNotice] = useState('');

  useEffect(() => {
    const closeMenu = () => setActiveMenuId(null);
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setActiveMenuId(null);
    };
    document.addEventListener('mousedown', closeMenu);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const uniqueBooks = useMemo(() => {
    const map = new Map();
    highlights.forEach((h) => {
      if (!map.has(h.bookId)) map.set(h.bookId, h.bookTitle);
    });
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [highlights]);

  const filteredHighlights = useMemo(() => {
    return highlights.filter((h) => {
      const matchesBook = selectedBook === 'all' || h.bookId === selectedBook;
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        h.quote.toLowerCase().includes(q) ||
        h.bookTitle.toLowerCase().includes(q);
      return matchesBook && matchesSearch;
    });
  }, [highlights, selectedBook, searchQuery]);

  const handleCopy = (hl) => {
    navigator.clipboard?.writeText(`"${hl.quote}" — ${hl.bookTitle} (${hl.author})`);
    setCopiedId(hl.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDelete = (hl) => {
    setLastDeleted(hl);
    setHighlights((prev) => prev.filter((item) => item.id !== hl.id));
  };

  const handleUndoDelete = () => {
    if (lastDeleted) {
      setHighlights((prev) => [lastDeleted, ...prev]);
      setLastDeleted(null);
    }
  };

  const handleExportNotes = () => {
    const content = filteredHighlights
      .map(
        (h) =>
          `## ${h.bookTitle} (${h.location})\n> "${h.quote}"\n${h.note ? `Note: ${h.note}\n` : ''
          }`
      )
      .join('\n---\n\n');
    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'neuroreader-highlights.md';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setExportNotice(`Exported ${filteredHighlights.length} highlight(s) as Markdown.`);
    setTimeout(() => setExportNotice(''), 3000);
  };

  const resolveBookForReader = (hl) => {
    const allSources = [...readingHistory, ...curatedBooks, ...libraryBooks];
    const match = allSources.find((b) => b.id === hl.bookId);
    if (match) return match;
    return {
      id: hl.bookId,
      slug: hl.slug || undefined,
      title: hl.bookTitle,
      author: hl.author,
    };
  };

  const hasActiveFilters =
    selectedBook !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="w-full pb-12">
      {/* Top Breadcrumb Bar */}
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#EFECE6] mb-6 sm:mb-8">
        <button
          type="button"
          onClick={onBackToProfile}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#4B3AE8] hover:text-[#3929D1] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <span className="hidden sm:inline-block text-[11px] font-bold tracking-[0.14em] uppercase text-[#8B8598]">
          HIGHLIGHTS &amp; NOTES
        </span>
      </div>

      {/* Editorial Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-7">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-[#111115] tracking-[-0.02em]">
            Highlights
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-[#686472]">
            {highlights.length} highlights · {uniqueBooks.length} books
          </span>

          {filteredHighlights.length > 0 && (
            <button
              type="button"
              onClick={handleExportNotes}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#141416] bg-[#141416] hover:bg-[#27272D] px-3.5 py-2 text-xs font-bold text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export notes</span>
            </button>
          )}
        </div>
      </div>

      {exportNotice && (
        <div
          role="status"
          className="mb-5 rounded-xl bg-[#E8F5ED] border border-[#B6D7C1] px-4 py-2.5 text-xs font-semibold text-[#1D7A4C]"
        >
          {exportNotice}
        </div>
      )}

      {lastDeleted && (
        <div className="mb-5 rounded-xl bg-[#FAF9FC] border border-[#E5E0EE] px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="text-[#585462] truncate">
            Deleted highlight from{' '}
            <strong className="text-[#141416]">{lastDeleted.bookTitle}</strong>.
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="px-2.5 py-1 rounded-lg bg-[#EFEBFD] text-[#4B3AE8] font-bold hover:bg-[#E4DDFB] transition-colors flex-shrink-0"
          >
            Undo
          </button>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="mb-7 space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#8B8598] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Search quotes or notes"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search quotes, notes, or book titles..."
              className="w-full rounded-xl border border-[#E5E0EE] bg-white pl-10 pr-9 py-2.5 text-sm text-[#141416] placeholder-[#8B8598] focus:outline-none focus:border-[#4B3AE8]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8B8598] hover:text-[#141416]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter highlights by book"
            value={selectedBook}
            onChange={(e) => setSelectedBook(e.target.value)}
            className="w-full sm:w-60 rounded-xl border border-[#E5E0EE] bg-white px-3.5 py-2.5 text-sm font-medium text-[#141416] focus:outline-none focus:border-[#4B3AE8]"
          >
            <option value="all">All books ({uniqueBooks.length})</option>
            {uniqueBooks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </div>

        {hasActiveFilters && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setSelectedBook('all');
                setSearchQuery('');
              }}
              className="text-xs font-semibold text-[#4B3AE8] hover:underline"
            >
              Reset filters
            </button>
          </div>
        )}
      </div>

      {/* Highlights Grid */}
      {filteredHighlights.length === 0 ? (
        <div className="rounded-2xl border border-[#EAE6F0] bg-[#FAF9FC] p-10 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#EFEBFD] text-[#4B3AE8] flex items-center justify-center mx-auto mb-3">
            <Highlighter className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-extrabold text-[#141416] mb-1">
            No matching highlights
          </h2>
          <p className="text-sm text-[#686472] max-w-sm mx-auto mb-4">
            Try clearing your search filter, or highlight passages while reading any book.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedBook('all');
                setSearchQuery('');
              }}
              className="px-4 py-2 rounded-xl bg-[#4B3AE8] text-white text-xs font-bold hover:bg-[#3C2CD6] transition-colors"
            >
              Show all highlights
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredHighlights.map((hl) => (
            <article
              key={hl.id}
              className="rounded-2xl border border-[#EAE6F0] hover:border-[#D4CCE3] bg-white p-5 flex flex-col justify-between transition-all hover:shadow-[0_10px_26px_rgba(20,16,44,0.05)]"
            >
              <div>
                {/* Card Header: Book Name + Timestamp */}
                <div className="flex items-start justify-between gap-2 mb-3.5">
                  <span className="text-xs font-semibold text-[#141416] min-w-0 truncate">
                    {hl.bookTitle}
                  </span>

                  <span className="text-[11px] font-medium text-[#8B8598] flex-shrink-0">
                    {hl.savedAt}
                  </span>
                </div>

                {/* Quote Block */}
                <blockquote className="text-[14.5px] text-[#141416] leading-relaxed font-medium">
                  “{hl.quote}”
                </blockquote>
              </div>

              {/* Card Action Footer */}
              <div className="flex items-center justify-between gap-2 pt-3.5 mt-4 border-t border-[#F1EEF7]">
                <button
                  type="button"
                  onClick={() => onOpenReader(resolveBookForReader(hl))}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4B3AE8] hover:text-[#3929D1] transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open in Reader</span>
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </button>

                <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveMenuId((prev) => (prev === hl.id ? null : hl.id))
                    }
                    aria-label={`More options for highlight from ${hl.bookTitle}`}
                    aria-expanded={activeMenuId === hl.id}
                    className="w-8 h-8 rounded-lg border border-[#E6E2EE] hover:border-[#CFC7DF] bg-white flex items-center justify-center text-[#524E5B] hover:text-[#141416] transition-colors"
                  >
                    <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                  </button>

                  {activeMenuId === hl.id && (
                    <div className="absolute right-0 bottom-full mb-1.5 w-36 bg-white border border-[#E5E5EA] rounded-xl py-1.5 shadow-xl z-20">
                      <button
                        type="button"
                        onClick={() => {
                          handleCopy(hl);
                          setActiveMenuId(null);
                        }}
                        className="w-full text-left px-3.5 py-1.5 text-xs text-[#141416] hover:bg-[#F7F7FA] flex items-center gap-2"
                      >
                        {copiedId === hl.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#1D7A4C]" aria-hidden="true" />
                            <span className="text-[#1D7A4C]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#524E5B]" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMenuId(null);
                          handleDelete(hl);
                        }}
                        className="w-full text-left px-3.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-2"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
