import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  X,
  User,
  Bookmark,
  Settings,
  HelpCircle,
  LogOut,
  ChevronRight,
  Crown,
  Pencil,
  Receipt,
  Accessibility,
} from 'lucide-react';
import UserAvatar from './UserAvatar';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function AccountDrawer({
  isOpen,
  onClose,
  profile,
  activeItem,
  onSelectItem,
  onSignOut,
  returnFocusRef,
  savedCount = 0,
  highlightsCount = 0,
  booksReadCount = 0,
  storageUsedBytes = 0,
  storageQuotaMb = 200,
  planLabel = 'Free plan',
  readAloudOn = true,
  onToggleReadAloud,
  onUpgradePremium,
  accessibilityState,
  onChangeAccessibility,
}) {
  if (!isOpen) return null;
  return (
    <AccountDrawerPanel
      onClose={onClose}
      profile={profile}
      activeItem={activeItem}
      onSelectItem={onSelectItem}
      onSignOut={onSignOut}
      returnFocusRef={returnFocusRef}
      savedCount={savedCount}
      highlightsCount={highlightsCount}
      booksReadCount={booksReadCount}
      storageUsedBytes={storageUsedBytes}
      storageQuotaMb={storageQuotaMb}
      planLabel={planLabel}
      readAloudOn={readAloudOn}
      onToggleReadAloud={onToggleReadAloud}
      onUpgradePremium={onUpgradePremium}
      accessibilityState={accessibilityState}
      onChangeAccessibility={onChangeAccessibility}
    />
  );
}

function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className="relative inline-flex h-[24px] w-[42px] flex-shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4B35DB]"
      style={{ backgroundColor: checked ? '#4B35DB' : '#D5D3DF' }}
    >
      <span
        className={`inline-block h-[20px] w-[20px] transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-[20px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

function AccountDrawerPanel({
  onClose,
  profile,
  activeItem,
  onSelectItem,
  onSignOut,
  returnFocusRef,
  savedCount,
  highlightsCount,
  booksReadCount,
  storageUsedBytes,
  storageQuotaMb,
  planLabel,
  readAloudOn,
  onToggleReadAloud,
  onUpgradePremium,
  accessibilityState,
  onChangeAccessibility,
}) {
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const capturedTriggerRef = useRef(null);

  const isDyslexicOn = accessibilityState?.fontMode === 'dyslexic';

  const usedMb = storageUsedBytes / (1024 * 1024);
  const storagePct = Math.min(100, Math.round((usedMb / Math.max(1, storageQuotaMb)) * 100));
  const storageUsedLabel =
    storageUsedBytes <= 0
      ? '0 MB used'
      : usedMb >= 1
        ? `${usedMb.toFixed(1)} MB used`
        : `${Math.max(1, Math.round(storageUsedBytes / 1024))} KB used`;

  const closeAndRestoreFocus = useCallback(() => {
    const target = returnFocusRef?.current || capturedTriggerRef.current;
    onClose();
    requestAnimationFrame(() => {
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    });
  }, [onClose, returnFocusRef]);

  useEffect(() => {
    capturedTriggerRef.current = document.activeElement;
    requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmSignOut) {
          setConfirmSignOut(false);
          return;
        }
        closeAndRestoreFocus();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeAndRestoreFocus, confirmSignOut]);

  const readingMenuItems = [
    {
      id: 'highlights',
      label: 'Highlights',
      subtitle: 'Notes and quotes you saved',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 20h16M6 15l9.5-9.5 3 3L9 18H6z" />
        </svg>
      ),
    },
    {
      id: 'saved-books',
      label: 'Saved books',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 4h12v16l-6-4-6 4z" />
        </svg>
      ),
    },
    {
      id: 'library',
      label: 'Purchases and rentals',
      subtitle: 'Your library books and rentals',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />
        </svg>
      ),
    },
  ];

  const accountMenuItems = [
    {
      id: 'edit-profile',
      label: 'Edit profile',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1-4.5 4-6 8-6s7 1.5 8 6" />
        </svg>
      ),
    },
    {
      id: 'accessibility',
      label: 'Accessibility settings',
      subtitle: 'Fonts, colours, spacing',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="4.5" r="1.5" />
          <path d="M4 8l8 1.5L20 8M12 9.5V14l-4 7M12 14l4 7" />
        </svg>
      ),
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </svg>
      ),
    },
    {
      id: 'help',
      label: 'Help and support',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01" />
        </svg>
      ),
    },
  ];

  const renderMenuRow = (item) => {
    const targetId = item.navTarget || item.id;
    const isActive = activeItem === item.id;

    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => onSelectItem(targetId)}
          aria-current={isActive ? 'page' : undefined}
          className="w-full py-3 px-1 flex items-center gap-3.5 text-left bg-white hover:bg-[#FAFAFC] rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#4B35DB]"
        >
          <span className="w-[20px] h-[20px] flex items-center justify-center flex-shrink-0">
            {item.icon}
          </span>

          <span className="flex-1 min-w-0 text-[15px] font-medium text-[#151515] leading-snug truncate">
            {item.label}
          </span>

          <span className="text-[18px] leading-none text-[#999999] flex-shrink-0" aria-hidden="true">
            ›
          </span>
        </button>
      </li>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-fade-in"
      onClick={closeAndRestoreFocus}
    >
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-drawer-name"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:w-[360px] h-full min-h-0 overflow-hidden bg-white border-l border-[#EAE6F0] flex flex-col drawer-slide-in shadow-2xl"
      >
        {/* Top Bar: Close */}
        <div className="px-4 pt-3 pb-1 flex items-center justify-end flex-shrink-0">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeAndRestoreFocus}
            aria-label="Close account menu"
            className="w-9 h-9 flex items-center justify-center text-[#5E5A68] hover:text-[#141416] hover:bg-[#F5F3F9] rounded-lg transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6 space-y-4">
          {/* Centered Identity Header */}
          <div className="flex flex-col items-center text-center pt-1">
            <UserAvatar
              name={profile.displayName}
              src={profile.avatarUrl}
              sizeClass="w-16 h-16 flex-shrink-0"
              textClass="text-xl font-extrabold"
              ringClass=""
            />

            <p
              id="account-drawer-name"
              className="font-editorial text-[22px] font-bold text-[#141416] leading-tight mt-3 truncate max-w-full"
            >
              {profile.displayName}
            </p>
            <p className="text-xs text-[#6B7280] truncate mt-0.5 max-w-full">
              {profile.email} · {planLabel}
            </p>
          </div>

          {/* Dark PDF Storage Card */}
          <div className="rounded-2xl bg-[#161521] p-4 text-white">
            <h3 className="text-sm font-bold leading-snug">PDF storage</h3>
            <p className="text-[11.5px] text-white/75 leading-relaxed mt-1">
              Upload more PDFs and sync them on every device with Premium.
            </p>

            {/* Progress Bar */}
            <div className="mt-3.5 h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div className="h-full rounded-full bg-[#4B35DB]" style={{ width: `${storagePct}%` }} />
            </div>

            <div className="flex items-center justify-between text-[11px] font-semibold text-white/90 mt-1.5">
              <span>{storageUsedLabel}</span>
              <span>{storageQuotaMb} MB total</span>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onUpgradePremium?.();
              }}
              className="mt-3.5 w-full py-2.5 px-3 rounded-xl bg-white hover:bg-[#F5F3FF] text-[#4B35DB] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Crown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upgrade to Premium</span>
            </button>
          </div>

          {/* 3-Column Reading Shortcuts */}
          <div className="grid grid-cols-3 divide-x divide-[#EFECE6] py-2 border-b border-[#EFECE6]">
            {[
              { id: 'highlights', label: 'Highlights', icon: readingMenuItems[0].icon },
              { id: 'saved-books', label: 'Saved books', icon: readingMenuItems[1].icon },
              { id: 'library', label: 'Purchases', icon: readingMenuItems[2].icon },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item.id)}
                className="flex flex-col items-center justify-center py-2 px-1 text-center hover:bg-[#FAFAFC] transition-colors cursor-pointer"
              >
                <span className="w-[20px] h-[20px] flex items-center justify-center">
                  {item.icon}
                </span>
                <span className="text-[12px] font-medium text-[#151515] mt-1.5 leading-tight">
                  {item.label}
                </span>
              </button>
            ))}
          </div>

          {/* Reading Comfort Toggles */}
          <div className="border-b border-[#EFECE6] pb-3 space-y-1">
            <div className="w-full py-2.5 px-1 flex items-center justify-between gap-3">
              <span className="text-[15px] font-medium text-[#151515] leading-snug">
                Dyslexia-friendly text
              </span>
              <ToggleSwitch
                checked={isDyslexicOn}
                label="Toggle dyslexia-friendly text"
                onChange={() =>
                  onChangeAccessibility?.({
                    fontMode: isDyslexicOn ? 'inter' : 'dyslexic',
                  })
                }
              />
            </div>

            <div className="w-full py-2.5 px-1 flex items-center justify-between gap-3">
              <span className="text-[15px] font-medium text-[#151515] leading-snug">
                Read aloud
              </span>
              <ToggleSwitch
                checked={readAloudOn}
                label="Toggle read aloud"
                onChange={() => onToggleReadAloud?.(!readAloudOn)}
              />
            </div>
          </div>

          {/* Account Links */}
          <div className="border-b border-[#EFECE6] pb-3">
            <ul>{accountMenuItems.map(renderMenuRow)}</ul>
          </div>

          {/* Sign Out */}
          <div className="pt-1">
            {!confirmSignOut ? (
              <button
                type="button"
                onClick={() => setConfirmSignOut(true)}
                className="px-1 py-1.5 text-left text-[15px] font-medium text-[#D93829] hover:text-[#B91C1C] transition-colors cursor-pointer"
              >
                Sign out
              </button>
            ) : (
              <div
                role="alertdialog"
                aria-labelledby="drawer-signout-label"
                className="py-1.5 px-2 flex items-center justify-between gap-2 rounded-xl bg-[#FEF2F2]"
              >
                <span id="drawer-signout-label" className="text-xs font-semibold text-[#141416]">
                  Sign out of session?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmSignOut(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#5E5A68] hover:bg-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmSignOut(false);
                      closeAndRestoreFocus();
                      onSignOut?.();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#D93829] text-white text-xs font-bold hover:bg-[#B91C1C]"
                  >
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
