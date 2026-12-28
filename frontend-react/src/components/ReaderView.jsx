import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Highlighter,
  History,
  Home,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Plus,
  Quote,
  ScanLine,
  Settings,
  Sparkles,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
  AlignJustify,
  Columns2,
  File,
  AlertCircle,
} from 'lucide-react';
import { getDocumentContent } from '../data/readerContent';
import { storageApi } from '../utils/storageApi';
import { bookstoreApi } from '../utils/bookstoreApi';
import { aiApi } from '../utils/aiApi';
import { paymentsApi } from '../utils/paymentsApi';
import {
  createPdfPerfTracker,
  pdfRenderQueue,
  RENDER_PRIORITY,
} from '../utils/pdfRenderQueue';
import PdfPageCanvas from './PdfPageCanvas';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js?v=1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_ASSISTANT_WIDTH = 360;
const MIN_ASSISTANT_WIDTH = 340;
const ASSISTANT_WIDTH_STORAGE_KEY = 'neuroread_assistant_width';

const FONT_FAMILIES = {
  serif: 'Georgia, "Newsreader", "Lora", "Times New Roman", serif',
  lexend: '"Lexend", "Inter", system-ui, sans-serif',
  inter: '"Inter", system-ui, sans-serif',
  dyslexic: '"OpenDyslexic", "Comic Sans MS", sans-serif',
};

function paginateParagraphs(paragraphs, wordsPerPage = 78) {
  const safeParagraphs =
    Array.isArray(paragraphs) && paragraphs.filter(Boolean).length > 0
      ? paragraphs.filter(Boolean)
      : [
        'Open any chapter or PDF document to experience a calm, distraction-free two-page reading spread designed for deep focus and effortless comprehension.',
        'Select any sentence or tap the sage sparkle button beside a highlighted passage to ask the Reading assistant for a plain-language explanation, summary, or definition right alongside your page.',
      ];

  // Ensure we always have enough content for at least 4 readable pages in the demo spread
  const expanded =
    safeParagraphs.length >= 4
      ? safeParagraphs
      : [
        ...safeParagraphs,
        'Reading deliberately means slowing down long enough to examine the core ideas in front of you. By stripping away unnecessary clutter and keeping your notes and assistant within arm’s reach, every page becomes easier to absorb.',
        'Use the Contents button above to jump directly to a spread, adjust font size or reading typeface using the Aa control in the top bar, or switch between single-page, two-page spread, and continuous list views below the book.',
        'When you return to a document later, your reading progress bar and bookmarked pages help you pick up exactly where you left off without losing momentum.',
        'Whether you are studying a dense textbook, reviewing a research paper, or unwinding with a classic essay, a warm parchment surface reduces eye strain during long reading sessions.',
      ];

  const pages = [];
  let current = [];
  let currentWords = 0;

  expanded.forEach((p) => {
    const wCount = String(p).trim().split(/\s+/).length;
    if (current.length > 0 && currentWords + wCount > wordsPerPage) {
      pages.push(current);
      current = [p];
      currentWords = wCount;
    } else {
      current.push(p);
      currentWords += wCount;
    }
  });
  if (current.length > 0) {
    pages.push(current);
  }
  // Ensure even number of pages for clean two-page spreads
  if (pages.length < 4) {
    while (pages.length < 4) {
      pages.push([
        'Continue exploring this section by asking the Reading assistant to summarize key takeaways, define unfamiliar vocabulary, or connect ideas across chapters.',
      ]);
    }
  }
  if (pages.length % 2 !== 0) {
    pages.push([
      'End of excerpt. Use the Contents menu to jump back to an earlier spread or return to your library to choose your next read.',
    ]);
  }
  return pages;
}

function buildMockReply(actionOrPrompt, bookTitle, pageNumber, selectedExcerpt) {
  const lower = actionOrPrompt.toLowerCase();
  if (lower.includes('summarize')) {
    return {
      title: `Key ideas · Page ${pageNumber}`,
      body: [
        `On this spread of ${bookTitle}, the author concentrates on stripping away distractions so you can engage directly with the essential ideas of the text.`,
        `The core takeaway is to read with intention: pause on claims that challenge your assumptions, note concrete examples, and connect each point back to the chapter’s main argument.`,
      ],
    };
  }
  if (lower.includes('define')) {
    return {
      title: `In-context definition`,
      body: [
        `In this passage, the highlighted phrasing carries a deliberate, reflective tone rather than a purely literal meaning. It emphasizes conscious choice and focused attention.`,
        `Think of it as choosing clarity over habit—examining what genuinely matters on the page before moving ahead.`,
      ],
    };
  }
  if (lower.includes('question') || lower.includes('theme')) {
    return {
      title: `Exploring the theme`,
      body: [
        `A central question raised here is: what changes when we slow down and examine the essential facts instead of skimming past them?`,
        `Consider how the author contrasts everyday busyness with quiet, intentional observation—a recurring motif throughout ${bookTitle}.`,
      ],
    };
  }
  return {
    title: 'NeuroReader AI',
    body: [
      selectedExcerpt
        ? `Here, the passage suggests approaching ideas with patience and curiosity rather than rushing toward a conclusion.`
        : `This section of ${bookTitle} highlights how focused reading turns complex material into clear, memorable insights.`,
      `Rather than passively scanning the lines, the author invites you to examine the underlying meaning and verify what resonates most with your own experience.`,
    ],
  };
}

export default function ReaderView({
  book,
  onBack,
  onOpenProfile,
  isSimulatedMobile = false,
  isSimulatedTablet = false,
  defaultFont = 'serif',
  defaultTheme = 'light',
  defaultTextSize = 0,
  defaultLineSpacing = 'relaxed',
  defaultSpeed = 1.0,
  focusMode = false,
  onChangeAccessibility,
  isBookSaved = false,
  onToggleSaveBook,
  onAddHighlight,
  onOpenPlans,
}) {
  const doc = useMemo(() => getDocumentContent(book), [book]);
  const bookTitle = book?.title || book?.name || doc?.title || 'Untitled Document';
  const bookAuthor = book?.author || doc?.author || 'NeuroReader Document';
  const fallbackPages = useMemo(() => paginateParagraphs(doc?.paragraphs), [doc?.paragraphs]);

  // Real PDF loading state (PDF.js)
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [pageTexts, setPageTexts] = useState({});
  const perfRef = useRef(null);
  const firstVisibleMarkedRef = useRef(false);

  const handlePageText = useCallback((pageNum, text) => {
    if (!text) return;
    setPageTexts((prev) => (prev[pageNum] === text ? prev : { ...prev, [pageNum]: text }));
  }, []);

  const handlePageRendered = useCallback((pageNum) => {
    const tracker = perfRef.current;
    if (!tracker) return;
    if (!firstVisibleMarkedRef.current) {
      firstVisibleMarkedRef.current = true;
      tracker.mark('time_to_first_visible_page');
    }
    if (pageNum === 1) tracker.mark('page_1_rendered');
    if (pageNum === 2) tracker.mark('page_2_rendered');
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask = null;

    const fetchSignedPdfUrl = async () => {
      const isLibraryBook = Boolean(book?.slug);
      const isUploadedFile = !isLibraryBook && typeof book?.id === 'string' && UUID_RE.test(book.id);
      const directUrl = book?.pdfUrl || book?.url || null;
      if (directUrl) return directUrl;
      if (isLibraryBook) {
        try {
          const res = await bookstoreApi.getReadUrl(book.slug);
          return res?.url || null;
        } catch (err) {
          if (book.isFree || err?.status === 403) {
            const res = await bookstoreApi.accessBook(book.slug);
            return res?.url || null;
          }
          throw err;
        }
      }
      if (isUploadedFile) {
        const res = await storageApi.getReadUrl(book.id);
        return res?.url || res?.read_url || res?.download_url || null;
      }
      return null;
    };

    const loadRealPdf = async (isRetry = false) => {
      if (!book) return;
      const isLibraryBook = Boolean(book.slug);
      const isUploadedFile = !isLibraryBook && typeof book.id === 'string' && UUID_RE.test(book.id);
      const directUrl = book.pdfUrl || book.url || null;

      if (!directUrl && !isLibraryBook && !isUploadedFile) {
        setPdfDoc(null);
        setPdfError('');
        setPdfLoading(false);
        return;
      }

      setPdfLoading(true);
      setPdfError('');
      if (!isRetry) {
        setPdfDoc(null);
        setPageTexts({});
      }

      try {
        const tracker = createPdfPerfTracker();
        perfRef.current = tracker;
        firstVisibleMarkedRef.current = false;

        const pdfUrl = await fetchSignedPdfUrl();
        tracker.mark('presigned_url_fetched');
        if (!pdfUrl) {
          throw new Error('No PDF URL returned for this document.');
        }
        if (cancelled) return;

        loadingTask = pdfjsLib.getDocument({
          url: pdfUrl,
          withCredentials: false,
          disableAutoFetch: true,
          disableStream: false,
          rangeChunkSize: 262144, // 256 KB chunks reduce S3 Range round trips
        });
        const loaded = await loadingTask.promise;
        tracker.mark('pdfjs_initialized');
        if (cancelled) {
          loaded.destroy?.();
          return;
        }
        setPdfDoc(loaded);
      } catch (err) {
        if (cancelled) return;
        // Automatically retry once with a fresh signed URL if S3 URL expired
        if (!isRetry && !directUrl && (err?.status === 403 || String(err?.message || '').includes('403'))) {
          loadRealPdf(true);
          return;
        }
        setPdfError(
          err?.status === 401
            ? 'Please sign in to read this PDF.'
            : err?.message || 'Unable to load the PDF file from storage.'
        );
      } finally {
        if (!cancelled) setPdfLoading(false);
      }
    };

    loadRealPdf(false);

    return () => {
      cancelled = true;
      pdfRenderQueue.clearAll();
      if (loadingTask) {
        try {
          loadingTask.destroy();
        } catch {
          // ignore
        }
      }
    };
  }, [book]);

  const isRealPdfMode = Boolean(pdfDoc);
  const totalPagesCount = isRealPdfMode ? pdfDoc.numPages : fallbackPages.length;
  const totalSpreads = Math.max(1, Math.ceil(totalPagesCount / 2));

  const [spreadIndex, setSpreadIndex] = useState(0); // 0-based spread index
  const [singlePageIndex, setSinglePageIndex] = useState(0);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => isSimulatedMobile || (typeof window !== 'undefined' && window.innerWidth < 640)
  );
  const [viewMode, setViewMode] = useState(
    () => (isSimulatedMobile || (typeof window !== 'undefined' && window.innerWidth < 640) ? 'list' : 'spread')
  ); // single | spread | list

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const mobile = isSimulatedMobile || window.innerWidth < 640;
      setIsMobileViewport(mobile);
      if (mobile) {
        setViewMode((prev) => (prev === 'spread' ? 'list' : prev));
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isSimulatedMobile]);
  const [zoom, setZoom] = useState(100);
  const [isTurning, setIsTurning] = useState(null); // 'next' | 'prev' | null
  const [pageInput, setPageInput] = useState('1');

  const leftPageNum = spreadIndex * 2 + 1;
  const rightPageNum = Math.min(totalPagesCount, spreadIndex * 2 + 2);
  const activePageNum = viewMode === 'single' ? singlePageIndex + 1 : leftPageNum;

  const [isBookmarked, setIsBookmarked] = useState(false);
  const [savedBookmarks, setSavedBookmarks] = useState([]);
  const [readerToast, setReaderToast] = useState('');
  const showToast = useCallback((msg) => {
    setReaderToast(msg);
    setTimeout(() => setReaderToast(''), 2200);
  }, []);
  const isPersonalFile = Boolean(book && !book.slug && typeof book.id === 'string' && UUID_RE.test(book.id));

  // Hydrate saved progress & bookmarks IN PARALLEL with PDF loading (no waterfall)
  useEffect(() => {
    if (!isPersonalFile) return;
    let active = true;
    Promise.all([
      storageApi.getProgress(book.id).catch(() => null),
      storageApi.listBookmarks(book.id).catch(() => []),
    ]).then(([prog, bms]) => {
      if (!active) return;
      if (prog?.current_page && prog.current_page > 1) {
        const safePage = pdfDoc ? Math.min(prog.current_page, pdfDoc.numPages) : prog.current_page;
        setSinglePageIndex(safePage - 1);
        setSpreadIndex(Math.floor((safePage - 1) / 2));
        setPageInput(String(safePage));
      }
      if (Array.isArray(bms)) {
        setSavedBookmarks(bms);
      }
    });
    return () => {
      active = false;
    };
  }, [isPersonalFile, book?.id]);

  // Keep bookmark icon synced with active page
  useEffect(() => {
    if (!isPersonalFile) return;
    setIsBookmarked(savedBookmarks.some((bm) => bm.page_number === activePageNum));
  }, [isPersonalFile, savedBookmarks, activePageNum]);

  // Debounced auto-save reading progress when turning pages
  useEffect(() => {
    if (!isPersonalFile || !pdfDoc) return undefined;
    const timer = setTimeout(() => {
      storageApi
        .updateProgress(book.id, {
          currentPage: activePageNum,
          totalPages: pdfDoc.numPages,
        })
        .catch(() => { });
    }, 900);
    return () => clearTimeout(timer);
  }, [isPersonalFile, book?.id, pdfDoc, activePageNum]);

  const handleToggleBookmark = async () => {
    if (!isPersonalFile) {
      setIsBookmarked((v) => !v);
      return;
    }
    const existing = savedBookmarks.find((bm) => bm.page_number === activePageNum);
    try {
      if (existing) {
        await storageApi.deleteBookmark(book.id, existing.id);
        setSavedBookmarks((prev) => prev.filter((bm) => bm.id !== existing.id));
        setIsBookmarked(false);
      } else {
        const created = await storageApi.createBookmark(book.id, {
          pageNumber: activePageNum,
          title: `${bookTitle} — Page ${activePageNum}`,
        });
        if (created) {
          setSavedBookmarks((prev) => [...prev, created]);
        }
        setIsBookmarked(true);
      }
    } catch {
      // Keep current state on network failure
    }
  };
  const [isContentsOpen, setIsContentsOpen] = useState(false);
  const [isTypographyOpen, setIsTypographyOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isSettingsOpen) return;
    const handleOutside = (e) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target)) {
        setIsSettingsOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setIsSettingsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isSettingsOpen]);
  const [mobilePane, setMobilePane] = useState('reader'); // reader | assistant

  // Typography & theme settings
  const [isDark, setIsDark] = useState(defaultTheme === 'dark' || defaultTheme === 'contrast');
  const [fontSize, setFontSize] = useState(15 + (Number(defaultTextSize) || 0) * 2);
  const [lineHeight, setLineHeight] = useState(
    defaultLineSpacing === 'compact' ? 1.45 : defaultLineSpacing === 'spacious' ? 1.95 : 1.68
  );
  const [fontKey, setFontKey] = useState(defaultFont in FONT_FAMILIES ? defaultFont : 'serif');
  const [reflowPdfText, setReflowPdfText] = useState(false);
  const [isFocusOn, setIsFocusOn] = useState(Boolean(focusMode));
  const [focusRulerY, setFocusRulerY] = useState(220);
  const [isReadingAloud, setIsReadingAloud] = useState(false);

  // Resizable Reading Assistant state
  const workspaceRef = useRef(null);
  const assistantWidthRef = useRef(DEFAULT_ASSISTANT_WIDTH);
  const dragStartRef = useRef({ startX: 0, startWidth: DEFAULT_ASSISTANT_WIDTH });
  const rafIdRef = useRef(null);
  const [isResizingAssistant, setIsResizingAssistant] = useState(false);
  const [assistantAriaWidth, setAssistantAriaWidth] = useState(DEFAULT_ASSISTANT_WIDTH);
  const [panelPosition, setPanelPosition] = useState(() => {
    try {
      const saved = localStorage.getItem('neuroread_ai_panel_pos');
      return saved === 'right' ? 'right' : 'left';
    } catch {
      return 'left';
    }
  });
  const handleChangePanelPosition = (pos) => {
    setPanelPosition(pos);
    try {
      localStorage.setItem('neuroread_ai_panel_pos', pos);
    } catch {
      // ignore
    }
  };

  const clampAssistantWidth = useCallback((w) => {
    const maxW = typeof window !== 'undefined' ? Math.max(MIN_ASSISTANT_WIDTH, Math.floor(window.innerWidth * 0.5)) : 640;
    return Math.min(maxW, Math.max(MIN_ASSISTANT_WIDTH, Math.round(w)));
  }, []);

  const applyAssistantWidthVar = useCallback((w) => {
    const clamped = clampAssistantWidth(w);
    assistantWidthRef.current = clamped;
    if (workspaceRef.current) {
      workspaceRef.current.style.setProperty('--assistant-width', `${clamped}px`);
    }
    return clamped;
  }, [clampAssistantWidth]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(ASSISTANT_WIDTH_STORAGE_KEY));
      const initial = Number.isFinite(saved) && saved >= MIN_ASSISTANT_WIDTH ? saved : DEFAULT_ASSISTANT_WIDTH;
      const clamped = applyAssistantWidthVar(initial);
      setAssistantAriaWidth(clamped);
    } catch {
      applyAssistantWidthVar(DEFAULT_ASSISTANT_WIDTH);
    }
  }, [applyAssistantWidthVar]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  const handleResizePointerDown = (e) => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStartRef.current = {
      startX: e.clientX,
      startWidth: assistantWidthRef.current,
    };
    setIsResizingAssistant(true);
  };

  const handleResizePointerMove = (e) => {
    if (!isResizingAssistant) return;
    const deltaX =
      panelPosition === 'left'
        ? e.clientX - dragStartRef.current.startX
        : dragStartRef.current.startX - e.clientX;
    const targetWidth = dragStartRef.current.startWidth + deltaX;
    if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    rafIdRef.current = requestAnimationFrame(() => {
      applyAssistantWidthVar(targetWidth);
    });
  };

  const finishAssistantResize = (e) => {
    if (!isResizingAssistant) return;
    if (e?.currentTarget?.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const finalWidth = applyAssistantWidthVar(assistantWidthRef.current);
    setAssistantAriaWidth(finalWidth);
    try {
      localStorage.setItem(ASSISTANT_WIDTH_STORAGE_KEY, String(finalWidth));
    } catch {
      // ignore
    }
    setIsResizingAssistant(false);
  };

  const handleResizeDoubleClick = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    const resetWidth = applyAssistantWidthVar(DEFAULT_ASSISTANT_WIDTH);
    setAssistantAriaWidth(resetWidth);
    try {
      localStorage.setItem(ASSISTANT_WIDTH_STORAGE_KEY, String(resetWidth));
    } catch {
      // ignore
    }
  };

  const handleResizeKeyDown = (e) => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const delta = e.key === 'ArrowLeft' ? 20 : -20;
    const nextWidth = applyAssistantWidthVar(assistantWidthRef.current + delta);
    setAssistantAriaWidth(nextWidth);
    try {
      localStorage.setItem(ASSISTANT_WIDTH_STORAGE_KEY, String(nextWidth));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    setIsFocusOn(Boolean(focusMode));
  }, [focusMode]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsReadingAloud(false);
  }, [activePageNum, viewMode]);

  const toggleFocusLine = () => {
    const next = !isFocusOn;
    setIsFocusOn(next);
    onChangeAccessibility?.({ focusMode: next });
  };

  const toggleReadAloud = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (isReadingAloud) {
      window.speechSynthesis.cancel();
      setIsReadingAloud(false);
      return;
    }
    const textToRead = isRealPdfMode
      ? pageTexts[activePageNum] || `Page ${activePageNum} of ${bookTitle}`
      : (fallbackPages[activePageNum - 1] || []).join(' ') || bookTitle;
    if (!textToRead.trim()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.rate = Number(defaultSpeed) || 1.0;
    utterance.onend = () => setIsReadingAloud(false);
    utterance.onerror = () => setIsReadingAloud(false);
    setIsReadingAloud(true);
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    setIsDark(defaultTheme === 'dark' || defaultTheme === 'contrast');
  }, [defaultTheme]);

  useEffect(() => {
    if (defaultFont in FONT_FAMILIES) {
      setFontKey(defaultFont);
    }
  }, [defaultFont]);

  useEffect(() => {
    setFontSize(15 + (Number(defaultTextSize) || 0) * 2);
  }, [defaultTextSize]);

  useEffect(() => {
    setLineHeight(
      defaultLineSpacing === 'compact' ? 1.45 : defaultLineSpacing === 'spacious' ? 1.95 : 1.68
    );
  }, [defaultLineSpacing]);

  const toggleDarkMode = () => {
    const next = !isDark;
    setIsDark(next);
    onChangeAccessibility?.({ readerTheme: next ? 'dark' : 'cream' });
  };

  // Reset to page 1 when switching books or finishing PDF load
  useEffect(() => {
    setSpreadIndex(0);
    setSinglePageIndex(0);
    setPageInput('1');
  }, [book?.id, pdfDoc]);

  // Floating selected-text AI toolbar state
  const [selectionMenu, setSelectionMenu] = useState(null); // { text, pageNumber, x, y }
  const [highlightNotice, setHighlightNotice] = useState(false);

  const updateSelectionMenu = useCallback(() => {
    const sel = window.getSelection?.();
    const text = sel?.toString()?.trim() || '';
    if (!text || text.length < 3 || !sel.rangeCount) {
      setSelectionMenu(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const node = range.startContainer?.nodeType === 1 ? range.startContainer : range.startContainer?.parentElement;
    // Only trigger for selections inside the reader workspace
    if (workspaceRef.current && node && !workspaceRef.current.contains(node)) {
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      return;
    }
    const pageEl = node?.closest?.('[data-pdf-page]');
    const detectedPage = pageEl ? Number(pageEl.getAttribute('data-pdf-page')) : activePageNum;
    setSelectionMenu({
      text: text.slice(0, 600),
      pageNumber: detectedPage || activePageNum,
      x: Math.min(window.innerWidth - 220, Math.max(16, rect.left + rect.width / 2)),
      y: Math.max(76, rect.top - 12),
    });
  }, [activePageNum]);

  const handleReaderMouseUp = useCallback(() => {
    updateSelectionMenu();
  }, [updateSelectionMenu]);

  // Support real mobile touch selection (iOS Safari / Android Chrome fire selectionchange, not mouseup)
  useEffect(() => {
    let timer = null;
    const onSelectionChange = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        updateSelectionMenu();
      }, 180);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      if (timer) clearTimeout(timer);
    };
  }, [updateSelectionMenu]);

  // Preload only nearby pages (N+1, N+2) for instant page turns
  useEffect(() => {
    if (!pdfDoc) return;
    const basePage = viewMode === 'single' ? singlePageIndex + 1 : spreadIndex * 2 + 2;
    [basePage + 1, basePage + 2].forEach((p) => {
      if (p >= 1 && p <= pdfDoc.numPages) {
        pdfDoc.getPage(p).catch(() => { });
      }
    });
  }, [pdfDoc, viewMode, singlePageIndex, spreadIndex]);

  // Highlight & Assistant conversation state
  const highlightedText = useMemo(() => {
    if (isRealPdfMode) {
      const text = pageTexts[rightPageNum] || pageTexts[leftPageNum] || '';
      const sentenceMatch = text.match(/^[^.!?]{25,180}[.!?]/);
      return sentenceMatch ? sentenceMatch[0] : text.slice(0, 140);
    }
    const firstRight = fallbackPages[spreadIndex * 2 + 1]?.[0] || fallbackPages[spreadIndex * 2]?.[0] || '';
    const sentenceMatch = String(firstRight).match(/^[^.!?]+[.!?]/);
    return sentenceMatch ? sentenceMatch[0] : String(firstRight).slice(0, 120);
  }, [isRealPdfMode, pageTexts, rightPageNum, leftPageNum, fallbackPages, spreadIndex]);

  const progressPct = useMemo(() => {
    const current = viewMode === 'single' ? singlePageIndex + 1 : rightPageNum;
    return Math.min(100, Math.max(1, Math.round((current / Math.max(1, totalPagesCount)) * 100)));
  }, [viewMode, singlePageIndex, rightPageNum, totalPagesCount]);

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [creditWallet, setCreditWallet] = useState(null);
  const [limitReached, setLimitReached] = useState(false);

  useEffect(() => {
    let active = true;
    paymentsApi
      .getCreditWallet()
      .then((w) => {
        if (!active || !w || typeof w.balance !== 'number') return;
        setCreditWallet(w);
        setLimitReached(w.balance <= 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const chatEndRef = useRef(null);
  const containerRef = useRef(null);

  useEffect(() => {
    setPageInput(String(activePageNum));
  }, [activePageNum]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const goNext = () => {
    if (viewMode === 'single') {
      if (singlePageIndex < totalPagesCount - 1) {
        setIsTurning('next');
        setTimeout(() => {
          setSinglePageIndex((p) => Math.min(totalPagesCount - 1, p + 1));
          setIsTurning(null);
        }, 160);
      }
      return;
    }
    if (spreadIndex < totalSpreads - 1) {
      setIsTurning('next');
      setTimeout(() => {
        setSpreadIndex((s) => Math.min(totalSpreads - 1, s + 1));
        setIsTurning(null);
      }, 180);
    }
  };

  const goPrev = () => {
    if (viewMode === 'single') {
      if (singlePageIndex > 0) {
        setIsTurning('prev');
        setTimeout(() => {
          setSinglePageIndex((p) => Math.max(0, p - 1));
          setIsTurning(null);
        }, 160);
      }
      return;
    }
    if (spreadIndex > 0) {
      setIsTurning('prev');
      setTimeout(() => {
        setSpreadIndex((s) => Math.max(0, s - 1));
        setIsTurning(null);
      }, 180);
    }
  };

  const jumpToPage = (rawNum) => {
    const num = Math.min(totalPagesCount, Math.max(1, Number(rawNum) || 1));
    setSinglePageIndex(num - 1);
    setSpreadIndex(Math.floor((num - 1) / 2));
    setPageInput(String(num));
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => { });
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => { });
      setIsFullscreen(false);
    }
  };

  const sendAssistantMessage = async (promptText, excerptText = '', explicitAction = null, overridePage = null) => {
    const trimmed = promptText.trim();
    if (!trimmed || aiLoading) return;
    const refPage = overridePage || (viewMode === 'single' ? singlePageIndex + 1 : rightPageNum);

    // Restrict AI bot when free token credits are exhausted & show plans
    if (limitReached || (creditWallet && creditWallet.balance <= 0)) {
      setLimitReached(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `limit-${Date.now()}`,
          role: 'assistant',
          page: refPage,
          body: [
            `You have reached your ${creditWallet?.limit?.toLocaleString?.() || '3,500'} free AI token credit limit. Please upgrade your plan to continue using Neurochat.`,
          ],
        },
      ]);
      onOpenPlans?.();
      return;
    }

    const userMsg = excerptText
      ? {
        id: `u-${Date.now()}`,
        role: 'user-quote',
        page: refPage,
        excerpt: excerptText.slice(0, 140),
        prompt: trimmed,
      }
      : {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed,
      };
    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    if (isSimulatedMobile || window.innerWidth < 1024) {
      setMobilePane('assistant');
    }

    setAiLoading(true);
    try {
      // Deduct estimated AI tokens server-side before invoking AI bot
      const estimatedTokens = Math.min(
        800,
        Math.max(120, Math.ceil((trimmed.length + (excerptText?.length || 0)) / 3) + 120)
      );
      try {
        const debit = await paymentsApi.consumeCredits({
          amount: estimatedTokens,
          reference_id: String(book?.id || book?.slug || 'reader'),
          idempotency_key: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          note: explicitAction || 'page_chat',
        });
        if (typeof debit?.balance === 'number') {
          setCreditWallet((prev) => ({ ...(prev || { limit: 50000 }), balance: debit.balance }));
          if (debit.balance <= 0) setLimitReached(true);
        }
      } catch (creditErr) {
        if (
          creditErr?.status === 402 ||
          creditErr?.code === 'INSUFFICIENT_CREDITS' ||
          creditErr?.code === 'DAILY_AI_LIMIT_REACHED'
        ) {
          const isDaily = creditErr?.code === 'DAILY_AI_LIMIT_REACHED';
          setLimitReached(true);
          if (!isDaily) {
            setCreditWallet((prev) => ({ ...(prev || { limit: 50000 }), balance: 0 }));
          }
          setMessages((prev) => [
            ...prev,
            {
              id: `limit-${Date.now()}`,
              role: 'assistant',
              page: refPage,
              body: [
                isDaily
                  ? 'You have used your 3 free AI requests for today. Upgrade your plan to keep chatting with NeuroAI.'
                  : 'You have used all your free AI token credits. Upgrade your plan to keep chatting with NeuroAI.',
              ],
            },
          ]);
          onOpenPlans?.();
          return;
        }
        if (creditErr?.status === 401) {
          setMessages((prev) => [
            ...prev,
            {
              id: `auth-${Date.now()}`,
              role: 'assistant',
              page: refPage,
              body: ['Please sign in to chat with NeuroAI.'],
            },
          ]);
          return;
        }
      }

      let res;
      if (excerptText && explicitAction) {
        res = await aiApi.selectedTextAction(explicitAction, {
          selectedText: excerptText,
          documentId: book?.slug ? null : book?.id || null,
          bookId: book?.slug ? book?.id || null : null,
          pageNumber: refPage,
          question: trimmed,
        });
      } else {
        const spreadText = [pageTexts[leftPageNum], pageTexts[rightPageNum]].filter(Boolean).join('\n\n');
        res = await aiApi.pageChat({
          bookId: book?.id || book?.slug || 'document',
          question: trimmed,
          pageNumber: refPage,
          pageText: spreadText || highlightedText || '',
          bookTitle,
        });
      }

      const paragraphs = String(res?.answer || '')
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      const citationPage = res?.citations?.[0]?.page_number || refPage;

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          page: citationPage,
          body: paragraphs.length > 0 ? paragraphs : ['No response text returned from AI service.'],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          page: refPage,
          body: [
            err?.message || 'AI service is currently unavailable. Please configure GEMINI_API_KEY or OPENAI_API_KEY in .env.',
          ],
        },
      ]);
    } finally {
      setAiLoading(false);
    }
  };

  const chaptersList = useMemo(() => {
    return Array.from({ length: totalSpreads }, (_, idx) => ({
      number: idx + 1,
      title:
        idx === 0
          ? doc?.chapterTitle || (isRealPdfMode ? 'Document Overview' : 'Opening Chapter')
          : `Pages ${idx * 2 + 1}–${Math.min(totalPagesCount, idx * 2 + 2)}`,
      left: idx * 2 + 1,
      right: Math.min(totalPagesCount, idx * 2 + 2),
    }));
  }, [totalSpreads, doc?.chapterTitle, isRealPdfMode, totalPagesCount]);

  const currentChapter = chaptersList[spreadIndex] || chaptersList[0];
  const isCompact = isSimulatedMobile || isSimulatedTablet;
  const canGoPrev = viewMode === 'single' ? singlePageIndex > 0 : spreadIndex > 0;
  const canGoNext =
    viewMode === 'single' ? singlePageIndex < totalPagesCount - 1 : spreadIndex < totalSpreads - 1;

  const renderPageContent = (pageParagraphs, pageNum, isRightPage = false) => {
    const isChapterStart = pageNum === 1;
    const isSpread = viewMode === 'spread';
    return (
      <div
        className={`flex flex-col justify-between h-full ${isSpread ? 'px-2.5 sm:px-8 py-3 sm:py-7' : 'px-5 sm:px-8 py-5 sm:py-7'
          }`}
      >
        {/* Running header */}
        <div>
          <div
            className={`flex items-center justify-between pb-2 sm:pb-2.5 mb-2.5 sm:mb-5 border-b text-[9px] sm:text-[10px] font-semibold tracking-[0.14em] uppercase ${isDark ? 'border-[#2A2B36] text-[#9A9AA6]' : 'border-[#ECECF2] text-[#8A8692]'
              }`}
          >
            <span className="truncate">{isRightPage ? currentChapter.title : bookTitle}</span>
          </div>

          {/* Optional book title on first page */}
          {isChapterStart && (
            <div className="mb-3 sm:mb-5">
              <p
                className={`text-[9px] sm:text-[10px] font-bold tracking-[0.16em] uppercase mb-1 sm:mb-1.5 ${isDark ? 'text-[#9A9AA6]' : 'text-[#64606E]'
                  }`}
              >
                CHAPTER 01
              </p>
              <h3
                className={`${isSpread ? 'text-sm sm:text-2xl' : 'text-xl sm:text-2xl'} font-normal leading-tight ${isDark ? 'text-[#F3F4F6]' : 'text-[#141416]'
                  }`}
                style={{ fontFamily: FONT_FAMILIES.serif }}
              >
                {bookTitle}
              </h3>
            </div>
          )}

          {/* Body prose */}
          <div
            className={`space-y-2.5 sm:space-y-4 select-text ${isDark ? 'text-[#E5E7EB]' : 'text-[#141416]'
              }`}
            style={{
              fontFamily: FONT_FAMILIES[fontKey] || FONT_FAMILIES.serif,
              fontSize: `${fontSize}px`,
              lineHeight,
            }}
          >
            {(pageParagraphs || []).map((para, pIdx) => {
              const showHighlight = isRightPage && pIdx === 0 && highlightedText;
              const focusParaClass = isFocusOn
                ? isDark
                  ? 'rounded-lg px-2 py-1 -mx-2 transition-colors hover:bg-[#4B3AE8]/15'
                  : 'rounded-lg px-2 py-1 -mx-2 transition-colors hover:bg-[#EFEBFD]/55'
                : '';
              if (showHighlight) {
                const rest = String(para).slice(highlightedText.length);
                return (
                  <div key={pIdx} className="relative group">
                    <p>
                      <mark
                        onClick={() =>
                          sendAssistantMessage(
                            'Explain this highlighted passage in plain language.',
                            highlightedText
                          )
                        }
                        className={`rounded px-1 py-0.5 cursor-pointer transition-colors ${isDark
                          ? 'bg-[#2C2559] text-[#F3F4F6] hover:bg-[#3A3173]'
                          : 'bg-[#EFEBFD] text-[#141416] hover:bg-[#E2DCFB]'
                          }`}
                      >
                        {highlightedText}
                      </mark>
                      {rest}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        sendAssistantMessage(
                          'What does this highlighted passage mean here?',
                          highlightedText
                        )
                      }
                      title="Ask Reading assistant about this passage"
                      className="hidden sm:flex items-center justify-center w-7 h-7 rounded-full bg-[#EFEAFB] hover:bg-[#2E1D44] text-[#5B44A8] hover:text-white border border-[#DDD2F2] shadow-xs absolute -right-7 top-0.5 transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              return <p key={pIdx}>{para}</p>;
            })}
          </div>
        </div>

        {/* Page number footer */}
        <div
          className={`pt-5 text-center text-[11px] font-medium tabular-nums ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'
            }`}
        >
          {pageNum}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`h-dvh overflow-hidden lg:h-auto lg:min-h-screen lg:overflow-visible lg:overflow-x-clip w-full flex flex-col transition-colors ${isDark ? 'bg-[#0C0B10] text-[#E2DFEB]' : 'bg-[#EAE6F2] text-[#231F1B]'
        }`}
    >
      {/* ── A. TOP NAVIGATION HEADER (Figma Soft Light / Black Mode) ─────── */}
      <header
        className={`sticky top-0 z-40 h-14 sm:h-[72px] border-b px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-4 transition-colors ${isDark ? 'bg-[#111015] border-[#26232F]' : 'bg-[#FAF7F2] border-[#E5DFD5]'
          }`}
      >
        {/* Left: Single Back Button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onBack}
            title="Back"
            aria-label="Back"
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium shrink-0 transition-colors cursor-pointer ${isDark
              ? 'bg-[#1D1B24] border-[#2F2C3B] text-[#D5D0E0] hover:bg-[#272431]'
              : 'bg-white border-[#E0DAD0] text-[#2E2A35] hover:bg-[#F3EFE8]'
              }`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
        </div>

        {/* Center: Decorated & Animated Book Title + Author */}
        <div className="reader-title-animated flex-1 flex flex-col items-center justify-center min-w-0 px-2">
          <div className="flex items-center justify-center gap-2 max-w-full">
            <span
              aria-hidden="true"
              className="hidden sm:inline-block w-1.5 h-1.5 rotate-45 rounded-[1px] bg-[#6D5CE7] shrink-0 opacity-80"
            />
            <h1
              className={`font-editorial text-base sm:text-[20px] font-bold leading-tight tracking-tight truncate ${
                isDark ? 'reader-title-gradient-dark' : 'reader-title-gradient-light'
              }`}
            >
              {bookTitle}
            </h1>
            <span
              aria-hidden="true"
              className="hidden sm:inline-block w-1.5 h-1.5 rotate-45 rounded-[1px] bg-[#6D5CE7] shrink-0 opacity-80"
            />
          </div>
          <div className="flex items-center justify-center gap-2 mt-0.5 max-w-full">
            <span aria-hidden="true" className="hidden sm:block h-px w-5 bg-gradient-to-r from-transparent to-[#6D5CE7]/60" />
            <span className={`text-[10.5px] sm:text-[11px] font-medium tracking-[0.06em] uppercase truncate ${isDark ? 'text-[#A6A2BF]' : 'text-[#6E687A]'}`}>
              {bookAuthor}
            </span>
            <span aria-hidden="true" className="hidden sm:block h-px w-5 bg-gradient-to-l from-transparent to-[#6D5CE7]/60" />
          </div>
        </div>

        {/* Right: Single Settings Button + Popover Menu */}
        <div ref={settingsRef} className="relative flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setIsSettingsOpen((prev) => !prev)}
            aria-expanded={isSettingsOpen}
            aria-haspopup="menu"
            aria-label="Reader settings"
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-all cursor-pointer ${
              isSettingsOpen
                ? 'bg-[#5B38D6] border-[#5B38D6] text-white shadow-sm'
                : isDark
                  ? 'bg-[#1D1B24] border-[#2F2C3B] text-[#D5D0E0] hover:bg-[#272431]'
                  : 'bg-white border-[#E0DAD0] text-[#2E2A35] hover:bg-[#F3EFE8]'
            }`}
          >
            <Settings className={`w-4 h-4 transition-transform duration-200 ${isSettingsOpen ? 'rotate-45' : ''}`} />
            <span>Settings</span>
          </button>

          {isSettingsOpen && (
            <div
              role="menu"
              className={`absolute right-0 top-[calc(100%+10px)] z-50 w-[292px] rounded-2xl border p-4 shadow-[0_18px_48px_rgba(12,10,28,0.28)] space-y-4 ${
                isDark
                  ? 'bg-[#181726] border-[#2B293E] text-[#ECEAF5]'
                  : 'bg-white border-[#E6E4EF] text-[#141416]'
              }`}
            >
              {/* Appearance */}
              <div className="flex items-center justify-between gap-3">
                <span className={`text-xs font-semibold ${isDark ? 'text-[#C8C4DE]' : 'text-[#3F3F46]'}`}>
                  Appearance
                </span>
                <button
                  type="button"
                  onClick={toggleDarkMode}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-[#222036] border-[#353252] text-[#ECEAF5] hover:bg-[#2C2A45]'
                      : 'bg-[#F5F4F9] border-[#E6E4EF] text-[#3F3F46] hover:bg-[#ECEAF5]'
                  }`}
                >
                  {isDark ? <Sun className="w-3.5 h-3.5 text-[#FFD166]" /> : <Moon className="w-3.5 h-3.5 text-[#6E687A]" />}
                  <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
                </button>
              </div>

              {/* Layout */}
              <div className="space-y-2">
                <span className={`block text-xs font-semibold ${isDark ? 'text-[#C8C4DE]' : 'text-[#3F3F46]'}`}>
                  Layout
                </span>
                <div
                  className={`grid grid-cols-2 gap-1 p-1 rounded-xl border ${
                    isDark ? 'bg-[#12111D] border-[#2B293E]' : 'bg-[#F5F4F9] border-[#E6E4EF]'
                  }`}
                >
                  {!isMobileViewport && (
                    <button
                      type="button"
                      onClick={() => setViewMode('spread')}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                        viewMode === 'spread'
                          ? isDark
                            ? 'bg-[#2A2842] text-[#B8AEFF] shadow-xs'
                            : 'bg-white text-[#4B3AE8] shadow-xs font-semibold'
                          : isDark
                            ? 'text-[#9E9AB8] hover:text-white'
                            : 'text-[#6E687A] hover:text-[#141416]'
                      }`}
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span>Book view</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                      viewMode === 'list'
                        ? isDark
                          ? 'bg-[#2A2842] text-[#B8AEFF] shadow-xs'
                          : 'bg-white text-[#4B3AE8] shadow-xs font-semibold'
                        : isDark
                          ? 'text-[#9E9AB8] hover:text-white'
                          : 'text-[#6E687A] hover:text-[#141416]'
                    }`}
                  >
                    <AlignJustify className="w-3.5 h-3.5" />
                    <span>Scrollable</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('single')}
                    className={`${!isMobileViewport ? 'col-span-2' : ''} inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                      viewMode === 'single'
                        ? isDark
                          ? 'bg-[#2A2842] text-[#B8AEFF] shadow-xs'
                          : 'bg-white text-[#4B3AE8] shadow-xs font-semibold'
                        : isDark
                          ? 'text-[#9E9AB8] hover:text-white'
                          : 'text-[#6E687A] hover:text-[#141416]'
                    }`}
                  >
                    <File className="w-3.5 h-3.5" />
                    <span>Single page</span>
                  </button>
                </div>
              </div>

              {/* Zoom */}
              <div className="flex items-center justify-between gap-3">
                <span className={`text-xs font-semibold ${isDark ? 'text-[#C8C4DE]' : 'text-[#3F3F46]'}`}>
                  Zoom
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(80, z - 10))}
                    aria-label="Zoom out"
                    className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                      isDark
                        ? 'border-[#2B293E] text-[#ECEAF5] hover:bg-[#252339]'
                        : 'border-[#E6E4EF] text-[#3F3F46] hover:bg-[#F5F4F9]'
                    }`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className={`w-11 text-center text-xs font-bold tabular-nums ${isDark ? 'text-white' : 'text-[#141416]'}`}>
                    {zoom}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(130, z + 10))}
                    aria-label="Zoom in"
                    className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                      isDark
                        ? 'border-[#2B293E] text-[#ECEAF5] hover:bg-[#252339]'
                        : 'border-[#E6E4EF] text-[#3F3F46] hover:bg-[#F5F4F9]'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className={`border-t ${isDark ? 'border-[#262436]' : 'border-[#EAE8F2]'}`} />

              {/* Reading Tools */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleBookmark}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    isBookmarked
                      ? isDark
                        ? 'bg-[#2C2559] border-[#4B3AE8]/50 text-[#C4BDFF]'
                        : 'bg-[#EFEBFD] border-[#D5CCFA] text-[#4B3AE8]'
                      : isDark
                        ? 'bg-[#12111D] border-[#2B293E] text-[#D4D0E8] hover:bg-[#222036]'
                        : 'bg-[#F7F6FA] border-[#E6E4EF] text-[#3F3F46] hover:bg-[#ECEAF5]'
                  }`}
                >
                  <Bookmark className={`w-3.5 h-3.5 shrink-0 ${isBookmarked ? 'fill-current' : ''}`} />
                  <span className="truncate">{isBookmarked ? 'Bookmarked' : 'Bookmark'}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleReadAloud}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    isReadingAloud
                      ? 'bg-[#4B3AE8] border-[#4B3AE8] text-white'
                      : isDark
                        ? 'bg-[#12111D] border-[#2B293E] text-[#D4D0E8] hover:bg-[#222036]'
                        : 'bg-[#F7F6FA] border-[#E6E4EF] text-[#3F3F46] hover:bg-[#ECEAF5]'
                  }`}
                >
                  {isReadingAloud ? <VolumeX className="w-3.5 h-3.5 shrink-0" /> : <Volume2 className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate">{isReadingAloud ? 'Stop audio' : 'Read aloud'}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleFocusLine}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    isFocusOn
                      ? isDark
                        ? 'bg-[#2C2559] border-[#4B3AE8]/50 text-[#C4BDFF]'
                        : 'bg-[#EFEBFD] border-[#D5CCFA] text-[#4B3AE8]'
                      : isDark
                        ? 'bg-[#12111D] border-[#2B293E] text-[#D4D0E8] hover:bg-[#222036]'
                        : 'bg-[#F7F6FA] border-[#E6E4EF] text-[#3F3F46] hover:bg-[#ECEAF5]'
                  }`}
                >
                  <ScanLine className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Focus line</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    toggleFullscreen();
                    setIsSettingsOpen(false);
                  }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-[#12111D] border-[#2B293E] text-[#D4D0E8] hover:bg-[#222036]'
                      : 'bg-[#F7F6FA] border-[#E6E4EF] text-[#3F3F46] hover:bg-[#ECEAF5]'
                  }`}
                >
                  {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 shrink-0" /> : <Maximize2 className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate">{isFullscreen ? 'Exit full' : 'Fullscreen'}</span>
                </button>
              </div>

              {/* Account */}
              <button
                type="button"
                onClick={() => {
                  setIsSettingsOpen(false);
                  onOpenProfile?.();
                }}
                className={`w-full flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-[#12111D] border-[#2B293E] text-[#ECEAF5] hover:bg-[#222036]'
                    : 'bg-[#F7F6FA] border-[#E6E4EF] text-[#141416] hover:bg-[#ECEAF5]'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Account</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Floating centered mobile bottom bar: [ < ] [ Ask me ] [ > ] */}
      {mobilePane === 'reader' && (
        <div
          className={`${isCompact ? 'flex' : 'flex lg:hidden'} fixed bottom-5 left-1/2 -translate-x-1/2 z-40 items-center gap-2.5`}
        >
          {viewMode === 'single' && (
            <button
              type="button"
              disabled={!canGoPrev}
              onClick={goPrev}
              aria-label="Previous page"
              className={`w-10 h-10 rounded-full border shadow-[0_8px_24px_rgba(20,16,44,0.3)] flex items-center justify-center disabled:opacity-35 transition-transform active:scale-95 cursor-pointer ${
                isDark
                  ? 'bg-[#1D1A2B]/95 border-[#3A3552] text-white backdrop-blur-md'
                  : 'bg-white/95 border-[#E0DAD0] text-[#2E2A35] backdrop-blur-md'
              }`}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobilePane('assistant')}
            aria-label="Open NeuroAI Ask me"
            className={`inline-flex items-center gap-2 pl-2 pr-4 py-2 rounded-full shadow-[0_12px_32px_rgba(38,24,104,0.45)] border font-semibold text-xs transition-transform active:scale-95 cursor-pointer ${
              isDark
                ? 'bg-[#1D1A2B]/95 border-[#5B44C8] text-white backdrop-blur-md'
                : 'bg-[#5B38D6] border-[#7B5BF0] text-white'
            }`}
          >
            <img
              src="/neuroai-purple-icon.png"
              alt="NeuroAI"
              className="w-6 h-6 rounded-lg object-cover flex-shrink-0 ring-1 ring-white/25"
            />
            <span>Ask me</span>
          </button>

          {viewMode === 'single' && (
            <button
              type="button"
              disabled={!canGoNext}
              onClick={goNext}
              aria-label="Next page"
              className="w-10 h-10 rounded-full bg-[#6342E8] hover:bg-[#5334D6] text-white shadow-[0_8px_24px_rgba(99,66,232,0.45)] flex items-center justify-center disabled:opacity-35 transition-transform active:scale-95 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>
      )}

      {/* ── B. MAIN WORKSPACE: LEFT READER PANE + RIGHT ASSISTANT SIDEBAR ── */}
      <div
        ref={workspaceRef}
        className={`flex-1 min-h-0 flex flex-col lg:flex-row ${isResizingAssistant ? 'is-resizing-assistant' : ''}`}
      >
        {/* READER PANE (Expands to use maximum available space) */}
        <main
          onMouseUp={handleReaderMouseUp}
          className={`${mobilePane === 'reader' ? 'flex' : 'hidden'
            } ${isCompact ? '' : 'lg:flex'} ${
            panelPosition === 'left' ? 'lg:order-2' : 'lg:order-1'
          } flex-1 min-h-0 flex-col overflow-hidden min-w-0 relative lg:h-[calc(100vh-68px)]`}
        >
          {/* Scrollable Book Content Area */}
          <div
            onMouseMove={(e) => {
              if (!isFocusOn) return;
              const rect = e.currentTarget.getBoundingClientRect();
              setFocusRulerY(e.clientY - rect.top + e.currentTarget.scrollTop);
            }}
            className="flex-1 min-h-0 overflow-y-auto book-viewer-scroll px-2 sm:px-3 lg:px-5 pt-1 sm:pt-2 pb-3 relative flex flex-col"
          >
            {isFocusOn && (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-3 sm:inset-x-8 h-12 rounded-xl border z-20 transition-transform duration-75 ${isDark
                  ? 'bg-[#4B3AE8]/15 border-[#6C5CE7]/40'
                  : 'bg-[#4B3AE8]/[0.08] border-[#4B3AE8]/25'
                  }`}
                style={{ top: `${Math.max(16, focusRulerY - 24)}px` }}
              />
            )}

            {/* Book Spread Stage (Full width for realistic large book reading) */}
            <div className="relative flex-1 flex items-center justify-center max-w-[1440px] w-full mx-auto my-0.5">
              {/* Floating Left Page-Turn Button */}
              {viewMode !== 'list' && (
                <button
                  type="button"
                  disabled={!canGoPrev}
                  onClick={goPrev}
                  aria-label="Previous spread"
                  className={`hidden sm:flex absolute left-1 xl:left-2 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full border shadow-md items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed transition-all cursor-pointer ${isDark
                    ? 'bg-[#222038] border-[#383459] text-[#E8E8EE] hover:bg-[#2F2B4D]'
                    : 'bg-white border-[#E5E5EA] text-[#141416] hover:bg-[#F7F7FA]'
                    }`}
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              {/* Book Container */}
              <div
                className={`w-full max-w-[1360px] px-0 sm:px-10 lg:px-12 ${isTurning === 'next'
                  ? 'book-flip-next'
                  : isTurning === 'prev'
                    ? 'book-flip-prev'
                    : ''
                  }`}
              >
                {pdfLoading ? (
                  <div
                    className={`w-full max-w-[920px] rounded-xl border shadow-[0_18px_45px_rgba(20,20,22,0.08)] min-h-[360px] sm:min-h-[520px] flex flex-col items-center justify-center gap-3 p-8 sm:p-10 ${isDark ? 'bg-[#181920] border-[#2A2B36]' : 'bg-white border-[#E5E5EA]'
                      }`}
                  >
                    <Loader2 className="w-7 h-7 animate-spin text-[#4B3AE8]" />
                    <p className={`text-sm font-semibold ${isDark ? 'text-[#F3F4F6]' : 'text-[#141416]'}`}>
                      Loading PDF document...
                    </p>
                    <p className={`text-xs ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'}`}>
                      Preparing crisp page rendering from secure storage
                    </p>
                  </div>
                ) : pdfError ? (
                  <div
                    className={`w-full max-w-[920px] rounded-xl border shadow-[0_18px_45px_rgba(20,20,22,0.08)] min-h-[340px] sm:min-h-[420px] flex flex-col items-center justify-center gap-3 p-8 sm:p-10 text-center ${isDark ? 'bg-[#181920] border-[#2A2B36]' : 'bg-white border-[#E5E5EA]'
                      }`}
                  >
                    <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                      <AlertCircle className="w-5 h-5" />
                    </div>
                    <p className={`text-sm font-bold ${isDark ? 'text-[#F3F4F6]' : 'text-[#141416]'}`}>
                      Could not open PDF
                    </p>
                    <p className={`text-xs max-w-sm ${isDark ? 'text-[#9A9AA6]' : 'text-[#64606E]'}`}>
                      {pdfError}
                    </p>
                    <button
                      type="button"
                      onClick={onBack}
                      className="mt-2 px-4 py-2 rounded-full bg-[#4B3AE8] hover:bg-[#3D2DD4] text-white text-xs font-semibold cursor-pointer"
                    >
                      Return to Library
                    </button>
                  </div>
                ) : viewMode === 'list' ? (
                  <div className="mx-auto max-w-[680px] w-full space-y-4">
                    {Array.from({ length: totalPagesCount }, (_, idx) => {
                      const pNum = idx + 1;
                      return (
                        <div
                          key={pNum}
                          className={`rounded-xl border shadow-sm overflow-hidden ${isDark ? 'bg-[#181722] border-[#2B2838]' : 'bg-white border-[#E5DFD5]'
                            }`}
                        >
                          {isRealPdfMode ? (
                            <div className="p-0.5 sm:p-4">
                              {reflowPdfText && pageTexts[pNum] ? (
                                <div
                                  className={`px-2 sm:px-4 py-2 select-text whitespace-pre-wrap ${isDark ? 'text-[#E5E7EB]' : 'text-[#141416]'}`}
                                  style={{
                                    fontFamily: FONT_FAMILIES[fontKey] || FONT_FAMILIES.serif,
                                    fontSize: `${Math.round(fontSize * (zoom / 100) * 10) / 10}px`,
                                    lineHeight,
                                  }}
                                >
                                  {pageTexts[pNum]}
                                </div>
                              ) : (
                                <PdfPageCanvas
                                  pdfDoc={pdfDoc}
                                  pageNumber={pNum}
                                  zoom={Math.round(zoom * (fontSize / 15))}
                                  lazy
                                  darkMode={isDark}
                                  pauseResize={isResizingAssistant}
                                  priority={
                                    pNum <= 2
                                      ? RENDER_PRIORITY.INITIAL_TWO
                                      : Math.abs(pNum - activePageNum) <= 1
                                        ? RENDER_PRIORITY.VISIBLE
                                        : Math.abs(pNum - activePageNum) <= 3
                                          ? RENDER_PRIORITY.NEARBY
                                          : RENDER_PRIORITY.BACKGROUND
                                  }
                                  onPageText={handlePageText}
                                  onPageRendered={handlePageRendered}
                                />
                              )}
                              <div className="pt-3 text-center text-[11px] font-medium text-[#8A8692] tabular-nums">
                                {pNum}
                              </div>
                            </div>
                          ) : (
                            renderPageContent(fallbackPages[idx], pNum, idx % 2 === 1)
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : viewMode === 'single' ? (
                  <div
                    className={`mx-auto max-w-[580px] w-full rounded-xl border shadow-[0_18px_45px_rgba(20,20,22,0.12)] min-h-[340px] sm:min-h-[520px] overflow-hidden ${isDark ? 'bg-[#181722] border-[#2B2838]' : 'bg-white border-[#E5DFD5]'
                      }`}
                  >
                    {isRealPdfMode ? (
                      <div className="p-1 sm:p-3">
                        {reflowPdfText && pageTexts[singlePageIndex + 1] ? (
                          <div
                            className={`px-2 sm:px-4 py-2 select-text whitespace-pre-wrap ${isDark ? 'text-[#E5E7EB]' : 'text-[#141416]'}`}
                            style={{
                              fontFamily: FONT_FAMILIES[fontKey] || FONT_FAMILIES.serif,
                              fontSize: `${Math.round(fontSize * (zoom / 100) * 10) / 10}px`,
                              lineHeight,
                            }}
                          >
                            {pageTexts[singlePageIndex + 1]}
                          </div>
                        ) : (
                          <PdfPageCanvas
                            pdfDoc={pdfDoc}
                            pageNumber={singlePageIndex + 1}
                            zoom={Math.round(zoom * (fontSize / 15))}
                            maxHeight={typeof window !== 'undefined' ? Math.max(460, window.innerHeight - 175) : 680}
                            darkMode={isDark}
                            pauseResize={isResizingAssistant}
                            priority={RENDER_PRIORITY.VISIBLE}
                            onPageText={handlePageText}
                            onPageRendered={handlePageRendered}
                          />
                        )}
                        <div className={`pt-3 text-center text-[11px] font-medium tabular-nums ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'}`}>
                          {singlePageIndex + 1}
                        </div>
                      </div>
                    ) : (
                      renderPageContent(
                        fallbackPages[singlePageIndex],
                        singlePageIndex + 1,
                        singlePageIndex % 2 === 1
                      )
                    )}
                  </div>
                ) : (
                  /* Default: 3D Open Two-Page Book Spread (Figma Parchment / Charcoal) */
                  <div className="relative">
                    {/* Stacked multi-page bottom edges */}
                    <div
                      aria-hidden="true"
                      className={`hidden sm:block absolute inset-x-1.5 -bottom-1.5 h-4 rounded-b-xl border ${
                        isDark ? 'bg-[#1A1821] border-[#2D2A36]' : 'bg-[#E9DAC0] border-[#D7C6A8]'
                      }`}
                    />
                    <div
                      aria-hidden="true"
                      className={`hidden sm:block absolute inset-x-3 -bottom-3 h-4 rounded-b-xl border ${
                        isDark ? 'bg-[#14131A] border-[#26232F]' : 'bg-[#DFCFAF] border-[#CEBB9A]'
                      }`}
                    />

                    <div
                      className={`relative grid grid-cols-2 rounded-2xl overflow-hidden border min-h-[320px] sm:min-h-[620px] lg:min-h-[700px] transition-colors ${isDark
                        ? 'bg-gradient-to-r from-[#1B1922] via-[#24212C] to-[#1B1922] border-[#2D2A36] shadow-[0_24px_60px_rgba(0,0,0,0.6)]'
                        : 'bg-gradient-to-r from-[#F7EBD3] via-[#EFE0C2] to-[#F7EBD3] border-[#D4C2A3] shadow-[0_22px_52px_rgba(52,38,18,0.18)]'
                        }`}
                    >
                      {/* Center spine shading */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-6 sm:w-14 z-10 bg-gradient-to-r from-transparent ${isDark ? 'via-[#0F0E14]/80' : 'via-[#9C8358]/25'
                          } to-transparent`}
                      />
                      <div
                        className={`border-r flex flex-col justify-between min-w-0 ${isDark ? 'border-[#2D2A36]' : 'border-[#D4C2A3]/70'
                          }`}
                      >
                        {isRealPdfMode ? (
                          <div className="flex flex-col justify-between h-full px-1.5 sm:px-4 py-2 sm:py-4">
                            <div
                              className={`pb-1.5 sm:pb-2 mb-2 border-b text-[9px] sm:text-[10px] font-semibold tracking-[0.14em] uppercase truncate ${isDark ? 'border-[#2A2B36] text-[#9A9AA6]' : 'border-[#ECECF2] text-[#8A8692]'
                                }`}
                            >
                              {bookTitle}
                            </div>
                            {reflowPdfText && pageTexts[leftPageNum] ? (
                              <div
                                className={`flex-1 px-1 sm:px-2 py-1 select-text whitespace-pre-wrap ${isDark ? 'text-[#E5E7EB]' : 'text-[#141416]'}`}
                                style={{
                                  fontFamily: FONT_FAMILIES[fontKey] || FONT_FAMILIES.serif,
                                  fontSize: `clamp(10px, 2.6vw, ${Math.round(fontSize * (zoom / 100) * 10) / 10}px)`,
                                  lineHeight,
                                }}
                              >
                                {pageTexts[leftPageNum]}
                              </div>
                            ) : (
                              <PdfPageCanvas
                                pdfDoc={pdfDoc}
                                pageNumber={leftPageNum}
                                zoom={Math.round(zoom * (fontSize / 15))}
                                darkMode={isDark}
                                pauseResize={isResizingAssistant}
                                priority={RENDER_PRIORITY.VISIBLE}
                                onPageText={handlePageText}
                                onPageRendered={handlePageRendered}
                              />
                            )}
                            <div className={`pt-2 text-center text-[10px] sm:text-[11px] font-medium tabular-nums ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'}`}>
                              {leftPageNum}
                            </div>
                          </div>
                        ) : (
                          renderPageContent(fallbackPages[spreadIndex * 2], leftPageNum, false)
                        )}
                      </div>
                      <div
                        className={`flex flex-col justify-between min-w-0 ${isDark ? 'bg-[#181920]' : 'bg-white'
                          }`}
                      >
                        {isRealPdfMode ? (
                          spreadIndex * 2 + 2 <= totalPagesCount ? (
                            <div className="flex flex-col justify-between h-full px-1.5 sm:px-4 py-2 sm:py-4 relative">
                              <div
                                className={`pb-1.5 sm:pb-2 mb-2 border-b text-[9px] sm:text-[10px] font-semibold tracking-[0.14em] uppercase truncate ${isDark ? 'border-[#2A2B36] text-[#9A9AA6]' : 'border-[#ECECF2] text-[#8A8692]'
                                  }`}
                              >
                                {currentChapter.title}
                              </div>
                              {reflowPdfText && pageTexts[rightPageNum] ? (
                                <div
                                  className={`flex-1 px-1 sm:px-2 py-1 select-text whitespace-pre-wrap ${isDark ? 'text-[#E5E7EB]' : 'text-[#141416]'}`}
                                  style={{
                                    fontFamily: FONT_FAMILIES[fontKey] || FONT_FAMILIES.serif,
                                    fontSize: `clamp(10px, 2.6vw, ${Math.round(fontSize * (zoom / 100) * 10) / 10}px)`,
                                    lineHeight,
                                  }}
                                >
                                  {pageTexts[rightPageNum]}
                                </div>
                              ) : (
                                <PdfPageCanvas
                                  pdfDoc={pdfDoc}
                                  pageNumber={rightPageNum}
                                  zoom={Math.round(zoom * (fontSize / 15))}
                                  darkMode={isDark}
                                  pauseResize={isResizingAssistant}
                                  priority={RENDER_PRIORITY.VISIBLE}
                                  onPageText={handlePageText}
                                  onPageRendered={handlePageRendered}
                                />
                              )}
                              <div className={`pt-2 text-center text-[10px] sm:text-[11px] font-medium tabular-nums ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'}`}>
                                {rightPageNum}
                              </div>
                            </div>
                          ) : (
                            <div className={`flex-1 flex items-center justify-center p-4 sm:p-10 text-xs italic ${isDark ? 'text-[#9A9AA6]' : 'text-[#8A8692]'}`}>
                              End of document
                            </div>
                          )
                        ) : (
                          renderPageContent(fallbackPages[spreadIndex * 2 + 1], rightPageNum, true)
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Floating Right Page-Turn Button */}
              {viewMode !== 'list' && (
                <button
                  type="button"
                  disabled={!canGoNext}
                  onClick={goNext}
                  aria-label="Next spread"
                  className={`hidden sm:flex absolute right-1 xl:right-2 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full text-white shadow-lg items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed transition-all cursor-pointer ${
                    isDark ? 'bg-[#6B46F0] hover:bg-[#5A36E0]' : 'bg-[#6342E8] hover:bg-[#5334D6]'
                  }`}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

        </main>

        {/* ── C. NEUROAI ASSISTANT SIDEBAR (Dockable Left/Right & Resizable on desktop) ── */}
        <aside
          className={`${mobilePane === 'assistant' ? 'flex' : 'hidden'
            } ${isCompact ? '' : 'lg:flex'} ${
            panelPosition === 'left'
              ? 'lg:order-1 lg:border-r'
              : 'lg:order-2 lg:border-l'
          } assistant-resizable-panel relative box-border w-full flex-shrink-0 flex-col min-w-0 border-t lg:border-t-0 h-[calc(100dvh-102px)] lg:h-[calc(100vh-72px)] lg:sticky lg:top-[72px] transition-colors ${
            isDark
              ? 'bg-[#111015] border-[#26232F] text-[#E2DFEB]'
              : 'bg-[#FAF7F2] border-[#E5DFD5] text-[#25222B]'
          }`}
        >
          {/* Invisible 8px Resize Grab Area (flips automatically with Left/Right docking) */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize NeuroAI panel"
            aria-valuemin={MIN_ASSISTANT_WIDTH}
            aria-valuemax={typeof window !== 'undefined' ? Math.max(MIN_ASSISTANT_WIDTH, Math.floor(window.innerWidth * 0.5)) : 640}
            aria-valuenow={assistantAriaWidth}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishAssistantResize}
            onPointerCancel={finishAssistantResize}
            onDoubleClick={handleResizeDoubleClick}
            onKeyDown={handleResizeKeyDown}
            className={`hidden lg:block assistant-resize-handle absolute top-0 bottom-0 ${
              panelPosition === 'left' ? '-right-1' : '-left-1'
            } w-2 z-30 cursor-col-resize focus:outline-none`}
          />
          <div className="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden">
            {/* NeuroAI Header */}
            <div className={`box-border min-w-0 px-5 pt-4 pb-3.5 border-b space-y-3 ${isDark ? 'border-[#262436]' : 'border-[#EAE8F2]'}`}>
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl overflow-hidden shadow-sm flex-shrink-0">
                    <img
                      src="/neuroai-purple-icon.png"
                      alt="NeuroAI"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <h2 className={`text-[15px] font-bold leading-tight truncate ${isDark ? 'text-white' : 'text-[#141416]'}`}>
                      NeuroAI
                    </h2>
                    <p className={`text-[11px] truncate ${isDark ? 'text-[#9E9AB8]' : 'text-[#6E687A]'}`}>
                      {bookTitle}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane('reader')}
                    className={`${isCompact ? 'inline-flex' : 'inline-flex lg:hidden'} items-center gap-1 px-2.5 py-1.5 rounded-full border text-[11px] font-semibold cursor-pointer ${
                      isDark
                        ? 'bg-[#1D1B24] border-[#2F2C3B] text-[#ECEAF5]'
                        : 'bg-white border-[#E0DAD0] text-[#2E2A35]'
                    }`}
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    title="New chat"
                    aria-label="New chat"
                    onClick={() => setMessages([])}
                    className={`w-8 h-8 rounded-full inline-flex items-center justify-center border transition-colors cursor-pointer flex-shrink-0 ${
                      isDark
                        ? 'bg-white/10 hover:bg-white/15 border-white/10 text-white'
                        : 'bg-white hover:bg-[#F5F3FA] border-[#E6E4EF] text-[#3F3F46]'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {limitReached && (
                <div className={`rounded-xl border px-3 py-2.5 text-[11.5px] flex items-center justify-between gap-2 ${
                  isDark
                    ? 'bg-[#23141D] border-[#4A2233] text-[#E28A9D]'
                    : 'bg-[#F9EBF0] border-[#F0CFD9] text-[#9E2A3B]'
                }`}>
                  <span>Free AI token limit (50,000) reached.</span>
                  <button
                    type="button"
                    onClick={() => onOpenPlans?.()}
                    className={`px-2.5 py-1 rounded-lg text-white font-semibold whitespace-nowrap cursor-pointer ${
                      isDark ? 'bg-[#6544EC] hover:bg-[#5534DC]' : 'bg-[#5B38D6] hover:bg-[#4B2AC6]'
                    }`}
                  >
                    View Plans
                  </button>
                </div>
              )}
            </div>

            {/* Scrollable Conversation */}
            <div className="box-border flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-5 py-4 space-y-5">
              {/* Conversation */}
              <div className="space-y-3.5">
                {messages.length === 0 ? (
                  <div className={`flex flex-col items-center text-center px-4 py-8 rounded-2xl border space-y-3 ${
                    isDark ? 'bg-[#1D1B30]/70 border-[#2C2A45]' : 'bg-[#F7F6FA] border-[#E6E4EF]'
                  }`}>
                    <div className="w-12 h-12 rounded-2xl overflow-hidden shadow-sm">
                      <img src="/neuroai-purple-icon.png" alt="NeuroAI" className="w-full h-full object-cover" />
                    </div>
                    <div className="space-y-1">
                      <p className={`text-sm font-bold ${isDark ? 'text-white' : 'text-[#141416]'}`}>
                        Welcome to NeuroAI
                      </p>
                      <p className={`text-xs leading-relaxed ${isDark ? 'text-[#A6A2BF]' : 'text-[#6E687A]'}`}>
                        Ask anything about <span className="font-semibold">{bookTitle}</span>, or highlight any text on the page to explain or summarize it.
                      </p>
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => {
                    if (msg.role === 'user-quote') {
                      return (
                        <div key={msg.id} className="space-y-2.5">
                          <div className={`rounded-xl border p-3 space-y-1 ${
                            isDark ? 'bg-[#1D1B30] border-[#2E2C47]' : 'bg-[#F7F6FA] border-[#E6E4EF]'
                          }`}>
                            <p
                              className={`text-xs italic leading-relaxed ${isDark ? 'text-[#CFCBE6]' : 'text-[#3F3F46]'}`}
                              style={{ fontFamily: FONT_FAMILIES.serif }}
                            >
                              &ldquo;{msg.excerpt}&rdquo;
                            </p>
                            <p className={`text-[10.5px] ${isDark ? 'text-[#9E9AB8]' : 'text-[#8A8692]'}`}>
                              Page {msg.page}
                            </p>
                          </div>
                          {msg.prompt && (
                            <div className="flex justify-end">
                              <div className={`max-w-[85%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-xs font-medium ${
                                isDark ? 'bg-[#4B3AE8] text-white' : 'bg-[#EFEBFD] text-[#4B3AE8]'
                              }`}>
                                {msg.prompt}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }
                    if (msg.role === 'user') {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className={`max-w-[85%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-xs font-medium ${
                            isDark ? 'bg-[#2E2344] text-[#E5DDF7]' : 'bg-[#E5DDF5] text-[#4332A6]'
                          }`}>
                            {msg.text}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={msg.id} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-md overflow-hidden flex-shrink-0">
                            <img
                              src="/neuroai-purple-icon.png"
                              alt="NeuroAI"
                              className="w-full h-full object-cover"
                            />
                          </span>
                          <span className={`text-xs font-bold ${isDark ? 'text-white' : 'text-[#141416]'}`}>NeuroAI</span>
                        </div>
                        <div className={`space-y-2 text-[12.5px] leading-relaxed ${isDark ? 'text-[#DDD9F0]' : 'text-[#3F3F46]'}`}>
                          {msg.body.map((line, i) => (
                            <p key={i}>{line}</p>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => jumpToPage(msg.page)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                            isDark
                              ? 'bg-[#1F1D28] hover:bg-[#2A2736] border-[#332F40] text-[#D5D0E0]'
                              : 'bg-[#F3F0EA] hover:bg-[#E8E3D9] border-[#DDD7CD] text-[#4A4552]'
                          }`}
                        >
                          <FileText className="w-3 h-3" />
                          <span>Page {msg.page}</span>
                        </button>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Bottom Composer */}
            <div className={`box-border min-w-0 px-5 py-3 sm:py-4 border-t space-y-2 ${
              isDark ? 'border-[#26232F] bg-[#111015]' : 'border-[#E5DFD5] bg-[#FAF7F2]'
            }`}>
              <form
                className={`box-border flex items-center gap-2 min-w-0 p-1.5 pl-4 rounded-full border focus-within:border-[#6342E8] transition-colors ${
                  isDark ? 'bg-[#191721] border-[#2E2A3A]' : 'bg-[#F2EFE9] border-[#DFD9CE]'
                }`}
                onSubmit={(e) => {
                  e.preventDefault();
                  sendAssistantMessage(chatInput);
                }}
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask about this book..."
                  className={`flex-1 text-xs bg-transparent focus:outline-none min-w-0 ${
                    isDark ? 'text-[#E2DFEB] placeholder-[#7C768B]' : 'text-[#25222B] placeholder-[#8A8279]'
                  }`}
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  aria-label="Send message"
                  className={`inline-flex items-center justify-center w-9 h-9 rounded-full text-white transition-colors cursor-pointer flex-shrink-0 ${
                    isDark
                      ? 'bg-[#6544EC] hover:bg-[#5534DC] disabled:bg-[#332A4A] disabled:text-[#8B82A4]'
                      : 'bg-[#5B38D6] hover:bg-[#4B2AC6] disabled:bg-[#D8CEE8] disabled:text-[#6B5A8E]'
                  }`}
                >
                  <ArrowRight className="w-4 h-4 -rotate-90" />
                </button>
              </form>
              <p className={`text-[10px] text-center ${isDark ? 'text-[#7F7B9A]' : 'text-[#8A8692]'}`}>
                AI can make mistakes. Check important details in the book.
              </p>
            </div>
          </div>
        </aside>
      </div>
      {highlightNotice && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-[#2B1B40] text-white text-xs font-semibold shadow-xl border border-[#5B44A8]"
        >
          Saved to Highlights!
        </div>
      )}
      {
        selectionMenu && (
          <div
            className="fixed z-50 left-1/2 bottom-4 -translate-x-1/2 sm:bottom-auto sm:-translate-y-full flex flex-wrap items-center justify-center gap-1 px-2.5 py-1.5 rounded-2xl bg-[#2B1B40] text-white shadow-2xl border border-[#4A346B] w-[94vw] sm:w-auto max-w-[94vw]"
            style={
              typeof window !== 'undefined' && window.innerWidth >= 640
                ? { left: selectionMenu.x, top: selectionMenu.y }
                : undefined
            }
          >
            <button
              type="button"
              onClick={() => {
                onAddHighlight?.({
                  bookId: book?.id || book?.slug || bookTitle,
                  slug: book?.slug || null,
                  bookTitle,
                  author: bookAuthor,
                  quote: selectionMenu.text,
                  page: selectionMenu.pageNumber || activePageNum,
                });
                setHighlightNotice(true);
                setTimeout(() => setHighlightNotice(false), 2200);
                setSelectionMenu(null);
                window.getSelection?.()?.removeAllRanges?.();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-[#FFD166] text-[#1F1733] hover:bg-[#FFE08A] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Highlighter className="w-3 h-3" />
              <span>Highlight</span>
            </button>
            {[
              { action: 'explain', label: 'Explain', prompt: 'Explain this selected text clearly.' },
              { action: 'simplify', label: 'Simplify', prompt: 'Simplify this selected text in plain language.' },
              { action: 'summarize', label: 'Summarize', prompt: 'Summarize this selected text concisely.' },
              { action: 'translate', label: 'Translate', prompt: 'Translate this selected text.' },
              { action: 'example', label: 'Give an example', prompt: 'Give a practical example of this concept.' },
              { action: 'ask', label: 'Ask AI', prompt: 'Tell me more about this selected passage.' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  sendAssistantMessage(item.prompt, selectionMenu.text, item.action, selectionMenu.pageNumber);
                  setSelectionMenu(null);
                  window.getSelection?.()?.removeAllRanges?.();
                }}
                className="px-2.5 py-1 rounded-xl text-[11px] font-semibold hover:bg-[#5B44A8] transition-colors whitespace-nowrap cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectionMenu(null)}
              className="p-1 rounded-lg text-[#C9BCE0] hover:text-white cursor-pointer"
              aria-label="Close selection menu"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      }

      {/* ── D. CONTENTS & PAGES MODAL OVERLAY ────────────────────────────── */}
      {
        isContentsOpen && (
          <div
            className="fixed inset-0 z-50 bg-[#1E1729]/35 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setIsContentsOpen(false)}
          >
            <div
              className="w-full max-w-md rounded-3xl bg-white border border-[#E6E2EE] shadow-2xl p-6 space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2
                    className="text-xl font-bold text-[#1E1729]"
                    style={{ fontFamily: FONT_FAMILIES.serif }}
                  >
                    Contents &amp; pages
                  </h2>
                  <p className="text-xs text-[#7A7485] mt-0.5">
                    {bookTitle} · {bookAuthor}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsContentsOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#6E687A] hover:bg-[#F5F2FA] cursor-pointer"
                  aria-label="Close contents"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF9FC] border border-[#E6E2EE]">
                <p className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#7A7485]">
                  Spread {String(currentChapter.number).padStart(2, '0')} /{' '}
                  {String(totalSpreads).padStart(2, '0')}
                </p>
                <p
                  className="text-base font-semibold text-[#1E1729] mt-1"
                  style={{ fontFamily: FONT_FAMILIES.serif }}
                >
                  {bookTitle}
                </p>
              </div>

              <div>
                <p className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#7A7485] mb-2.5">
                  Jump to a spread
                </p>
                <div className="flex flex-wrap gap-2">
                  {chaptersList.map((ch, idx) => {
                    const active = idx === spreadIndex;
                    return (
                      <button
                        key={ch.number}
                        type="button"
                        onClick={() => {
                          setSpreadIndex(idx);
                          setSinglePageIndex(ch.left - 1);
                          setIsContentsOpen(false);
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${active
                          ? 'bg-[#EFEBFD] border-[#CFC7F8] text-[#4B3AE8]'
                          : 'bg-white border-[#E5E5EA] text-[#52525B] hover:bg-[#F7F7FA]'
                          }`}
                      >
                        {ch.left}–{ch.right}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setIsContentsOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#2E1D44] hover:bg-[#221433] text-white transition-colors ml-auto cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      }
    </div >
  );
}
