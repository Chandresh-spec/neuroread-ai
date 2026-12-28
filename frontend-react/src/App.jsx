import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { queryClient } from './utils/queryClient';
import Navbar from './components/Navbar';
import HeroBanner from './components/HeroBanner';
import TrendingSection from './components/TrendingSection';
import PickUpSection from './components/PickUpSection';
import ReadingFeaturesSection from './components/ReadingFeaturesSection';
import MostReadSection from './components/MostReadSection';
import FreeBookshelfSection from './components/FreeBookshelfSection';
import PremiumSection from './components/PremiumSection';
import PdfWorkflowSection from './components/PdfWorkflowSection';
import Footer from './components/Footer';
import MobileBottomNav from './components/MobileBottomNav';
import SearchModal from './components/SearchModal';
import AddFileModal from './components/AddFileModal';
import PreferencesModal from './components/PreferencesModal';
import AccountDrawer from './components/AccountDrawer';
import LoginModal from './components/LoginModal';
import BookActionModal from './components/BookActionModal';
import { INITIAL_SAVED_ITEMS, INITIAL_HIGHLIGHTS } from './data/userCollections';
import { authApi } from './utils/apiClient';
import { storageApi } from './utils/storageApi';

// Route-level & heavy modal code splitting so the initial Home bundle stays light
const LibrarySection = lazy(() => import('./components/LibrarySection'));
const MyFilesSection = lazy(() => import('./components/MyFilesSection'));
const SavedBooksSection = lazy(() => import('./components/SavedBooksSection'));
const HighlightsSection = lazy(() => import('./components/HighlightsSection'));
const EditProfilePage = lazy(() => import('./components/EditProfilePage'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const AccessibilityPage = lazy(() => import('./components/AccessibilityPage'));
const HelpPage = lazy(() => import('./components/HelpPage'));
const BookDetailPage = lazy(() => import('./components/BookDetailPage'));
const ReaderView = lazy(() => import('./components/ReaderView'));
const AudioPlayerModal = lazy(() => import('./components/AudioPlayerModal'));
const OnboardingTour = lazy(() => import('./components/OnboardingTour'));

function PageLoader() {
  return (
    <div
      className="flex min-h-[40vh] w-full items-center justify-center py-12"
      role="status"
      aria-live="polite"
      aria-label="Loading view"
    >
      <div className="flex flex-col items-center gap-3 text-sm text-[#71717A]">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#E4E4E7] border-t-[#4B3AE8]" />
        <span>Loading…</span>
      </div>
    </div>
  );
}

function mapBackendDocument(doc) {
  const bytes = doc.size_bytes || 0;
  const size =
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const createdMs = doc.created_at ? new Date(doc.created_at).getTime() : Date.now();
  return {
    id: doc.id,
    name: doc.display_name || doc.original_filename,
    format: doc.file_extension || 'pdf',
    size,
    sizeBytes: bytes,
    uploadedAt: doc.created_at ? new Date(doc.created_at).toLocaleDateString() : 'Uploaded just now',
    timestamp: createdMs,
    tags: [(doc.file_extension || 'pdf').toUpperCase(), doc.status === 'AVAILABLE' ? 'Ready' : doc.status],
    progressPercent: doc.reading_progress ? Math.round(Number(doc.reading_progress.progress_percentage)) : null,
    isBookmarked: Boolean(doc.is_bookmarked),
    status: doc.status,
  };
}

const INITIAL_PROFILE = {
  displayName: 'Alex Morgan',
  email: 'alex.morgan@neuroread.app',
  avatarUrl:
    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=240&h=240&q=80',
};

const ACCOUNT_SUBPAGES = new Set([
  'edit-profile',
  'highlights',
  'saved-books',
  'accessibility',
  'settings',
  'help',
]);

export default function App() {
  // User Profile & Audio Defaults State (persisted locally)
  const [profile, setProfile] = useState(() => {
    try {
      const saved = localStorage.getItem('neuroread_profile');
      return saved ? { ...INITIAL_PROFILE, ...JSON.parse(saved) } : INITIAL_PROFILE;
    } catch {
      return INITIAL_PROFILE;
    }
  });
  const [audioDefaults, setAudioDefaults] = useState(() => {
    try {
      const saved = localStorage.getItem('neuroread_audio_defaults');
      return saved
        ? { voiceId: 'system-default', playbackSpeed: 1.0, readAloudEnabled: true, ...JSON.parse(saved) }
        : { voiceId: 'system-default', playbackSpeed: 1.0, readAloudEnabled: true };
    } catch {
      return { voiceId: 'system-default', playbackSpeed: 1.0, readAloudEnabled: true };
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('neuroread_profile', JSON.stringify(profile));
    } catch {
      // ignore storage quota errors
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem('neuroread_audio_defaults', JSON.stringify(audioDefaults));
    } catch {
      // ignore
    }
  }, [audioDefaults]);

  // Shared Library Collections (persisted locally so saved books & highlights survive refresh)
  const [savedItems, setSavedItems] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('neuroread_saved_items') || 'null');
      return Array.isArray(raw) ? raw : INITIAL_SAVED_ITEMS;
    } catch {
      return INITIAL_SAVED_ITEMS;
    }
  });
  const [highlights, setHighlights] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('neuroread_highlights') || 'null');
      return Array.isArray(raw) ? raw : INITIAL_HIGHLIGHTS;
    } catch {
      return INITIAL_HIGHLIGHTS;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('neuroread_saved_items', JSON.stringify(savedItems));
    } catch {
      // ignore
    }
  }, [savedItems]);
  useEffect(() => {
    try {
      localStorage.setItem('neuroread_highlights', JSON.stringify(highlights));
    } catch {
      // ignore
    }
  }, [highlights]);

  const handleToggleSaveBook = (book) => {
    if (!book) return;
    const bookId = book.id || book.slug || book.title;
    setSavedItems((prev) => {
      const exists = prev.some((i) => i.id === bookId);
      if (exists) return prev.filter((i) => i.id !== bookId);
      const isPersonalDoc = !book.slug && !book.isFree && typeof book.id === 'string';
      return [
        {
          id: bookId,
          slug: book.slug || null,
          title: book.title || book.name || 'Untitled',
          author: book.author || 'NeuroReader',
          category: book.genre || book.category_name || 'Library',
          savedType: isPersonalDoc && book.format ? 'file' : 'ebook',
          format: book.format || 'PDF',
          coverUrl: book.coverUrl || book.cover_url || null,
          savedAt: 'Just now',
          isFree: Boolean(book.isFree),
        },
        ...prev,
      ];
    });
  };

  const handleAddHighlight = (entry) => {
    if (!entry?.quote) return;
    const newHighlight = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bookId: entry.bookId,
      slug: entry.slug || null,
      bookTitle: entry.bookTitle || 'Untitled',
      author: entry.author || 'NeuroReader',
      quote: entry.quote,
      location: `Page ${entry.page || 1}`,
      savedAt: 'Just now',
      note: '',
    };
    setHighlights((prev) => [newHighlight, ...prev]);
  };
  const [userFiles, setUserFiles] = useState([]);

  // Accessibility & Preferences State (persisted locally)
  const [fontMode, setFontMode] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('neuroread_accessibility') || '{}');
      return saved.fontMode || 'inter';
    } catch {
      return 'inter';
    }
  });
  const [textSize, setTextSize] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('neuroread_accessibility') || '{}');
      return typeof saved.textSize === 'number' ? saved.textSize : 0;
    } catch {
      return 0;
    }
  });
  const [lineSpacing, setLineSpacing] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('neuroread_accessibility') || '{}');
      return saved.lineSpacing || 'relaxed';
    } catch {
      return 'relaxed';
    }
  });
  const [readerTheme, setReaderTheme] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('neuroread_accessibility') || '{}');
      return saved.readerTheme || 'cream';
    } catch {
      return 'cream';
    }
  });
  const [focusMode, setFocusMode] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('neuroread_accessibility') || '{}');
      return Boolean(saved.focusMode);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        'neuroread_accessibility',
        JSON.stringify({ fontMode, textSize, lineSpacing, readerTheme, focusMode })
      );
    } catch {
      // ignore
    }
  }, [fontMode, textSize, lineSpacing, readerTheme, focusMode]);

  // Navigation State
  const [activeNav, setActiveNav] = useState('home');
  const [detailBook, setDetailBook] = useState(null);
  const [readerBook, setReaderBook] = useState(null);
  const [accountNotice, setAccountNotice] = useState('');
  const [openedFromAccountMenu, setOpenedFromAccountMenu] = useState(false);
  const navBeforeAccountRef = useRef('home');
  const skipNextAccountPopRef = useRef(false);
  const avatarTriggerRef = useRef(null);
  const bodySearchRef = useRef(null);

  // Modals & Drawer State
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isAddFileOpen, setIsAddFileOpen] = useState(false);
  const [isAudioPlayerOpen, setIsAudioPlayerOpen] = useState(false);
  const [isPreferencesOpen, setIsPreferencesOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [libraryInitialTab, setLibraryInitialTab] = useState('all');
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [onboardingKey, setOnboardingKey] = useState('default');
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => localStorage.getItem('neuroread_auth') === 'true'
  );
  const [userRole, setUserRole] = useState('user');

  // Restore authentication session on browser mount
  useEffect(() => {
    let isMounted = true;
    async function restoreSession() {
      try {
        const user = await authApi.getMe();
        if (user && isMounted) {
          setProfile((prev) => ({
            ...prev,
            displayName: user.full_name || prev.displayName,
            email: user.email || prev.email,
          }));
          setIsAuthenticated(true);
          setUserRole(user.role || 'user');
          try {
            const res = await storageApi.listFiles({ pageSize: 50 });
            if (isMounted && Array.isArray(res?.results)) {
              setUserFiles(res.results.map(mapBackendDocument));
            }
          } catch {
            // Keep existing list if storage service is unavailable
          }
        }
      } catch (err) {
        // Unauthenticated or expired session
      }
    }
    restoreSession();

    const handleExpired = () => {
      setIsAuthenticated(false);
      setUserFiles([]);
      setReaderBook(null);
      queryClient.removeQueries({ queryKey: ['storage-quota'] });
      setIsLoginOpen(true);
      localStorage.removeItem('neuroread_auth');
    };
    window.addEventListener('neuroread:auth:expired', handleExpired);
    return () => {
      isMounted = false;
      window.removeEventListener('neuroread:auth:expired', handleExpired);
    };
  }, []);
  const [selectedAudioBook, setSelectedAudioBook] = useState(null);
  const [bookActionTarget, setBookActionTarget] = useState(null);
  const [isPremiumPlansOpen, setIsPremiumPlansOpen] = useState(false);

  const handleNavChange = (nextNav) => {
    setIsAccountMenuOpen(false);
    setOpenedFromAccountMenu(false);
    setDetailBook(null);
    setActiveNav(nextNav);
  };

  const handleSelectAccountItem = (itemId) => {
    if (!ACCOUNT_SUBPAGES.has(activeNav)) {
      navBeforeAccountRef.current = activeNav;
    }
    setDetailBook(null);
    setReaderBook(null);
    setOpenedFromAccountMenu(true);
    setIsAccountMenuOpen(false);
    if (itemId === 'purchases') {
      setLibraryInitialTab('owned');
      setActiveNav('library');
      window.history.pushState({ neuroreadAccountPage: 'library' }, '');
      return;
    }
    setLibraryInitialTab('all');
    setActiveNav(itemId);
    window.history.pushState({ neuroreadAccountPage: itemId }, '');
  };

  const handleBackFromAccountPage = useCallback((fromPopState = false) => {
    setOpenedFromAccountMenu(false);
    setActiveNav(navBeforeAccountRef.current || 'home');
    setIsAccountMenuOpen(true);
    if (!fromPopState && window.history.state?.neuroreadAccountPage) {
      skipNextAccountPopRef.current = true;
      window.history.back();
    }
  }, []);

  // Keyboard shortcut: Ctrl+K/Cmd+K for search; Esc on account-opened subpages returns to account menu
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
        return;
      }
      if (
        e.key === 'Escape' &&
        openedFromAccountMenu &&
        ACCOUNT_SUBPAGES.has(activeNav) &&
        !isSearchOpen &&
        !isAddFileOpen &&
        !isAudioPlayerOpen &&
        !isPreferencesOpen &&
        !isAccountMenuOpen &&
        !readerBook
      ) {
        e.preventDefault();
        handleBackFromAccountPage(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeNav,
    openedFromAccountMenu,
    isSearchOpen,
    isAddFileOpen,
    isAudioPlayerOpen,
    isPreferencesOpen,
    isAccountMenuOpen,
    readerBook,
    handleBackFromAccountPage,
  ]);

  // Browser back button support when a page was opened from the account menu
  useEffect(() => {
    const handlePopState = () => {
      if (skipNextAccountPopRef.current) {
        skipNextAccountPopRef.current = false;
        return;
      }
      if (openedFromAccountMenu && ACCOUNT_SUBPAGES.has(activeNav)) {
        handleBackFromAccountPage(true);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeNav, openedFromAccountMenu, handleBackFromAccountPage]);

  // Text scaling & font class mapping
  const textSizeClasses = {
    '-1': 'text-[92%]',
    0: 'text-[100%]',
    1: 'text-[108%]',
    2: 'text-[116%]',
    3: 'text-[124%]',
  }[textSize] || 'text-[100%]';

  const fontClass =
    {
      dyslexic: 'font-dyslexic',
      lexend: 'font-lexend',
      atkinson: 'font-atkinson',
      inter: '',
    }[fontMode] || '';

  const lineSpacingClass =
    {
      compact: 'leading-normal',
      relaxed: 'leading-relaxed',
      spacious: 'leading-loose',
    }[lineSpacing] || 'leading-relaxed';

  // Handlers
  const handleOpenAudioBook = (book) => {
    setSelectedAudioBook(book);
    setIsAudioPlayerOpen(true);
  };

  const handleOpenReader = (book) => {
    setReaderBook(book);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenBookDetail = (book) => {
    setDetailBook(book);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUploadAvatar = async (croppedDataUrl) => {
    await new Promise((resolve) => setTimeout(resolve, 350));
    setProfile((prev) => ({ ...prev, avatarUrl: croppedDataUrl }));
  };

  const handleRemoveAvatar = () => {
    setProfile((prev) => ({ ...prev, avatarUrl: '' }));
  };

  const handleDownloadData = () => {
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      profile: {
        displayName: profile.displayName,
        email: profile.email,
      },
      accessibilityPreferences: {
        fontMode,
        textSize,
        lineSpacing,
        readerTheme,
        focusMode,
      },
      audioDefaults,
      savedBooks: savedItems.map((b) => ({ id: b.id, title: b.title, author: b.author })),
      highlights,
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'neuroread-account-data.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleAuthSuccess = async (authUser) => {
    setProfile((prev) => ({
      ...prev,
      displayName: authUser?.displayName || prev.displayName,
      email: authUser?.email || prev.email,
    }));
    setUserFiles([]);
    setReaderBook(null);
    queryClient.removeQueries({ queryKey: ['storage-quota'] });
    setIsAuthenticated(true);
    setUserRole(authUser?.role || 'user');
    localStorage.setItem('neuroread_auth', 'true');
    const userKey = String(authUser?.email || authUser?.id || 'default').toLowerCase();
    setOnboardingKey(userKey);
    try {
      if (localStorage.getItem(`nr_onboarding_done:${userKey}`) !== '1') {
        setIsOnboardingOpen(true);
      }
    } catch {
      // ignore storage errors
    }
    try {
      const res = await storageApi.listFiles({ pageSize: 50 });
      if (Array.isArray(res?.results)) {
        setUserFiles(res.results.map(mapBackendDocument));
      }
    } catch {
      setUserFiles([]);
    }
    setAccountNotice(`Welcome back, ${authUser?.displayName || profile.displayName}!`);
    setTimeout(() => setAccountNotice(''), 4000);
  };

  const handleSignOut = async () => {
    try {
      await authApi.logout();
    } catch (e) {
      // Ignored
    }
    setIsAuthenticated(false);
    setUserRole('user');
    setUserFiles([]);
    setReaderBook(null);
    queryClient.removeQueries({ queryKey: ['storage-quota'] });
    localStorage.removeItem('neuroread_auth');
    localStorage.removeItem('neuroread_access_token');
    setIsAccountMenuOpen(false);
    setOpenedFromAccountMenu(false);
    setAccountNotice('You have signed out of your session.');
    setTimeout(() => setAccountNotice(''), 4000);
  };

  const handleDeleteAccount = () => {
    setProfile({
      ...INITIAL_PROFILE,
      displayName: 'Guest Reader',
      email: 'guest@neuroread.app',
      avatarUrl: '',
    });
    setSavedItems([]);
    setHighlights([]);
    setOpenedFromAccountMenu(false);
    setActiveNav('home');
    setAccountNotice('Your account data has been cleared from this session.');
    setTimeout(() => setAccountNotice(''), 5000);
  };

  const accessibilityState = {
    fontMode,
    textSize,
    lineSpacing,
    readerTheme,
    focusMode,
  };

  const handleChangeAccessibility = (patch) => {
    if ('fontMode' in patch) setFontMode(patch.fontMode);
    if ('textSize' in patch) setTextSize(patch.textSize);
    if ('lineSpacing' in patch) setLineSpacing(patch.lineSpacing);
    if ('readerTheme' in patch) setReaderTheme(patch.readerTheme);
    if ('focusMode' in patch) setFocusMode(patch.focusMode);
  };

  return (
    <div className={`min-h-screen bg-white text-[#141416] ${fontClass} ${lineSpacingClass}`}>
      {readerBook ? (
        /* Dedicated 3-Pane / Mobile-Tabbed Accessible Reader View */
        <Suspense
          fallback={
            <div className="flex min-h-screen w-full items-center justify-center bg-[#18151F] text-[#E9E4F5]">
              <PageLoader />
            </div>
          }
        >
          <ReaderView
            book={readerBook}
            onBack={() => setReaderBook(null)}
            onOpenSearch={() => setIsSearchOpen(true)}
            onOpenAddFile={() => setIsAddFileOpen(true)}
            onOpenProfile={() => setIsAccountMenuOpen(true)}
            defaultTheme={readerTheme}
            defaultFont={fontMode}
            defaultTextSize={textSize}
            defaultLineSpacing={lineSpacing}
            defaultSpeed={audioDefaults.playbackSpeed}
            focusMode={focusMode}
            onChangeAccessibility={handleChangeAccessibility}
            isBookSaved={savedItems.some(
              (i) => i.id === (readerBook.id || readerBook.slug || readerBook.title)
            )}
            onToggleSaveBook={handleToggleSaveBook}
            onAddHighlight={handleAddHighlight}
            onOpenPlans={() => setIsPremiumPlansOpen(true)}
          />
        </Suspense>
      ) : (
        /* App Frame */
        <div className={`min-h-screen flex flex-col ${textSizeClasses}`}>
          {/* Top Horizontal Header / Menu Bar */}
          <Navbar
            activeNav={activeNav}
            setActiveNav={handleNavChange}
            onOpenSearch={() => setIsSearchOpen(true)}
            onOpenProfile={() => setIsAccountMenuOpen(true)}
            onOpenLogin={() => setIsLoginOpen(true)}
            isAuthenticated={isAuthenticated}
            onOpenVoiceReader={() => {
              setSelectedAudioBook(null);
              setIsAudioPlayerOpen(true);
            }}
            isAdmin={userRole === 'admin'}
            profile={profile}
            avatarButtonRef={avatarTriggerRef}
          />

          {accountNotice && (
            <div
              role="status"
              aria-live="polite"
              className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 pt-4"
            >
              <div className="bg-white border border-[#E4E4E7] rounded-md px-4 py-3 text-sm text-[#141416]">
                {accountNotice}
              </div>
            </div>
          )}

          {/* Main Centered Container */}
          <div className="flex-1 flex w-full">
            <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-10 xl:px-12 py-6 sm:py-8 space-y-8 sm:space-y-10 pb-6">
              <Suspense fallback={<PageLoader />}>
              {detailBook ? (
                <BookDetailPage
                  key={detailBook.id}
                  book={detailBook}
                  onBack={() => setDetailBook(null)}
                  onStartReading={handleOpenReader}
                  onSelectBook={handleOpenBookDetail}
                  onOpenReaderSettings={() => setIsPreferencesOpen(true)}
                  onOpenAudio={handleOpenAudioBook}
                  onExploreAll={() => {
                    setDetailBook(null);
                    handleNavChange('library');
                  }}
                  onBookAction={(book, mode) => setBookActionTarget({ book, mode })}
                />
              ) : activeNav === 'library' ? (
                <LibrarySection
                  onOpenReader={handleOpenReader}
                  onSelectBook={handleOpenBookDetail}
                  savedIds={new Set(savedItems.map((i) => i.id))}
                  onToggleSaveBook={handleToggleSaveBook}
                  initialTab={libraryInitialTab}
                />
              ) : activeNav === 'my-files' ? (
                <MyFilesSection
                  files={isAuthenticated ? userFiles : []}
                  onUpdateFiles={setUserFiles}
                  onOpenFile={handleOpenReader}
                  onOpenAudio={handleOpenAudioBook}
                  onOpenUpload={() => setIsAddFileOpen(true)}
                />
              ) : activeNav === 'saved-books' ? (
                <SavedBooksSection
                  onOpenReader={handleOpenReader}
                  onOpenAudio={handleOpenAudioBook}
                  onExploreLibrary={() => handleNavChange('library')}
                  savedItems={savedItems}
                  setSavedItems={setSavedItems}
                  onBack={
                    openedFromAccountMenu
                      ? () => handleBackFromAccountPage(false)
                      : () => handleNavChange('home')
                  }
                />
              ) : activeNav === 'highlights' ? (
                <HighlightsSection
                  onOpenReader={handleOpenReader}
                  highlights={highlights}
                  setHighlights={setHighlights}
                  onBackToProfile={() => handleBackFromAccountPage(false)}
                />
              ) : activeNav === 'edit-profile' ? (
                <EditProfilePage
                  profile={profile}
                  onSaveProfile={(updated) => setProfile((prev) => ({ ...prev, ...updated }))}
                  onUploadAvatar={handleUploadAvatar}
                  onRemoveAvatar={handleRemoveAvatar}
                  accessibilityState={accessibilityState}
                  onChangeAccessibility={handleChangeAccessibility}
                  audioDefaults={audioDefaults}
                  onSaveAudioDefaults={setAudioDefaults}
                  onBack={() => handleBackFromAccountPage(false)}
                />
              ) : activeNav === 'accessibility' ? (
                <AccessibilityPage
                  accessibilityState={accessibilityState}
                  onChangeAccessibility={handleChangeAccessibility}
                  onBack={() => handleBackFromAccountPage(false)}
                />
              ) : activeNav === 'settings' ? (
                <SettingsPage
                  profile={profile}
                  onSaveProfile={(updated) => setProfile((prev) => ({ ...prev, ...updated }))}
                  accessibilityState={accessibilityState}
                  onChangeAccessibility={handleChangeAccessibility}
                  audioDefaults={audioDefaults}
                  onSaveAudioDefaults={setAudioDefaults}
                  onOpenEditProfile={() => handleSelectAccountItem('edit-profile')}
                  onDownloadData={handleDownloadData}
                  onDeleteAccount={handleDeleteAccount}
                  onBack={() => handleBackFromAccountPage(false)}
                />
              ) : activeNav === 'help' ? (
                <HelpPage
                  onBack={() => handleBackFromAccountPage(false)}
                />
              ) : (
                /* Home View */
                <>
                  {/* Hero Banner */}
                  <HeroBanner
                    onExplore={() => handleNavChange('library')}
                    onTryAudio={() => {
                      setSelectedAudioBook(null);
                      setIsAudioPlayerOpen(true);
                    }}
                    onUploadPdf={() => setIsAddFileOpen(true)}
                    onExplorePremium={() => setIsPremiumPlansOpen(true)}
                  />

                  {/* Trending Now */}
                  <TrendingSection
                    onSelectBook={handleOpenBookDetail}
                    onBookAction={(book, mode) => setBookActionTarget({ book, mode })}
                    onExploreAll={() => handleNavChange('library')}
                    savedIds={new Set(savedItems.map((i) => i.id))}
                    onToggleSaveBook={handleToggleSaveBook}
                  />

                  {/* Pick up where you left off (visible for signed-in readers) */}
                  {isAuthenticated && (
                    <PickUpSection
                      onContinueReading={handleOpenReader}
                      onContinueListening={handleOpenAudioBook}
                      onViewHistory={() => handleNavChange('saved-books')}
                    />
                  )}

                  {/* Reading Features + Live Interactive Reader Preview */}
                  <ReadingFeaturesSection />

                  {/* Most Read This Week */}
                  <MostReadSection
                    onSelectBook={handleOpenBookDetail}
                    onBookAction={(book, mode) => setBookActionTarget({ book, mode })}
                    onExploreAll={() => handleNavChange('library')}
                  />

                  {/* Free Bookshelf */}
                  <FreeBookshelfSection
                    onSelectBook={handleOpenBookDetail}
                    onExploreAll={() => handleNavChange('library')}
                  />

                  {/* Premium Storage */}
                  <PremiumSection
                    isPlansOpen={isPremiumPlansOpen}
                    onOpenChange={setIsPremiumPlansOpen}
                  />

                  {/* PDF Workflow */}
                  <PdfWorkflowSection
                    onUploadPdf={() => setIsAddFileOpen(true)}
                  />
                </>
              )}
              </Suspense>
            </main>
          </div>

          {/* Full-Bleed Dark Editorial Footer */}
          <Footer
            onNavigate={handleNavChange}
            onOpenPreferences={() => setIsPreferencesOpen(true)}
          />

          {/* Mobile Bottom Navigation Bar (< 768px) */}
          <MobileBottomNav
            activeNav={activeNav}
            setActiveNav={handleNavChange}
            onOpenProfile={() => setIsAccountMenuOpen((prev) => !prev)}
            onOpenLogin={() => setIsLoginOpen(true)}
            isAccountMenuOpen={isAccountMenuOpen}
            isAuthenticated={isAuthenticated}
            profile={profile}
          />
        </div>
      )}

      {/* Modals & Account Drawer */}
      <SearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectBook={handleOpenBookDetail}
      />

      <AddFileModal
        isOpen={isAddFileOpen}
        onClose={() => setIsAddFileOpen(false)}
        onFileAdded={(newFile) => {
          const format = newFile.format || 'pdf';
          const uploadedEntry = {
            id: newFile.id || `upload-${Date.now()}`,
            name: newFile.name || newFile.title,
            format,
            size: newFile.size || '1.0 MB',
            sizeBytes: newFile.sizeBytes || 1048576,
            uploadedAt: 'Uploaded just now',
            timestamp: Date.now(),
            tags: [format.toUpperCase(), 'Uploaded'],
            progressPercent: null,
            isBookmarked: false,
          };
          setUserFiles((prev) => [uploadedEntry, ...prev]);
          setAccountNotice(`File "${newFile.title}" added to My files.`);
          setTimeout(() => setAccountNotice(''), 4000);
        }}
      />

      {isAudioPlayerOpen && (
        <Suspense fallback={null}>
          <AudioPlayerModal
            key={selectedAudioBook?.id || 'default'}
            isOpen={isAudioPlayerOpen}
            onClose={() => setIsAudioPlayerOpen(false)}
            book={selectedAudioBook}
            defaultSpeed={audioDefaults.playbackSpeed}
          />
        </Suspense>
      )}

      <PreferencesModal
        isOpen={isPreferencesOpen}
        onClose={() => setIsPreferencesOpen(false)}
        fontMode={fontMode}
        setFontMode={setFontMode}
        textSize={textSize}
        setTextSize={setTextSize}
        lineSpacing={lineSpacing}
        setLineSpacing={setLineSpacing}
        readerTheme={readerTheme}
        setReaderTheme={setReaderTheme}
        focusMode={focusMode}
        setFocusMode={setFocusMode}
      />

      <AccountDrawer
        isOpen={isAccountMenuOpen}
        onClose={() => setIsAccountMenuOpen(false)}
        profile={profile}
        activeItem={ACCOUNT_SUBPAGES.has(activeNav) ? activeNav : ''}
        onSelectItem={handleSelectAccountItem}
        onSignOut={handleSignOut}
        savedCount={savedItems.length}
        highlightsCount={highlights.length}
        booksReadCount={
          (isAuthenticated ? userFiles.filter((f) => (f.progressPercent || 0) > 0).length : 0) +
          savedItems.length
        }
        storageUsedBytes={
          isAuthenticated
            ? userFiles.reduce((sum, f) => sum + (Number(f.sizeBytes) || 0), 0)
            : 0
        }
        storageQuotaMb={200}
        planLabel={userRole === 'admin' ? 'Admin' : 'Free plan'}
        readAloudOn={audioDefaults.readAloudEnabled !== false}
        onToggleReadAloud={(next) => {
          setAudioDefaults((prev) => ({ ...prev, readAloudEnabled: next }));
          if (next) {
            setSelectedAudioBook(readerBook || detailBook || null);
            setIsAccountMenuOpen(false);
            setIsAudioPlayerOpen(true);
          } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
          }
        }}
        onUpgradePremium={() => setIsPremiumPlansOpen(true)}
        accessibilityState={accessibilityState}
        onChangeAccessibility={handleChangeAccessibility}
        returnFocusRef={avatarTriggerRef}
      />

      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      <BookActionModal
        key={bookActionTarget ? `${bookActionTarget.book.id}-${bookActionTarget.mode}` : 'none'}
        book={bookActionTarget?.book}
        initialMode={bookActionTarget?.mode || 'rent'}
        isOpen={!!bookActionTarget}
        onClose={() => setBookActionTarget(null)}
        onStartReading={handleOpenReader}
      />

      {(readerBook || activeNav !== 'home' || detailBook) && (
        <PremiumSection
          isPlansOpen={isPremiumPlansOpen}
          onOpenChange={setIsPremiumPlansOpen}
          modalOnly
        />
      )}

      {isOnboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingTour
            isOpen={isOnboardingOpen}
            onClose={() => {
              setIsOnboardingOpen(false);
              try {
                localStorage.setItem(`nr_onboarding_done:${onboardingKey}`, '1');
              } catch {
                // ignore
              }
            }}
            onNavigate={(navId) => handleNavChange(navId)}
          />
        </Suspense>
      )}

      <span className="hidden" aria-hidden="true"
      />
    </div>
  );
}
