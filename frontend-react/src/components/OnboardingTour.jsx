import React, { useState, useEffect, useCallback, useLayoutEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  FileText,
  MousePointerClick,
  Sparkles,
  User,
  X,
} from 'lucide-react';

const TOUR_STEPS = [
  {
    id: 'welcome',
    target: null,
    eyebrow: 'Interactive tour · 1 of 5',
    title: 'Welcome to NeuroReader',
    description:
      'Let’s take a quick hands-on tour. We’ll highlight each real button so you can click it yourself and explore the app.',
    actionLabel: null,
    icon: Sparkles,
    useMascot: true,
    accent: 'from-[#17132A] via-[#2B2058] to-[#4B3AE8]',
  },
  {
    id: 'home',
    target: 'home',
    eyebrow: 'Step 2 of 5 · Try it',
    title: 'Discover trending books',
    description:
      'Click the highlighted Discover button to browse trending reads, free classics, and popular picks.',
    actionLabel: 'Click "Discover" to continue',
    icon: Compass,
  },
  {
    id: 'library',
    target: 'library',
    eyebrow: 'Step 3 of 5 · Try it',
    title: 'Open My Library',
    description:
      'Click the highlighted My Library button to see all books, filter by genre or price, and switch to your Owned books.',
    actionLabel: 'Click "My Library" to continue',
    icon: BookOpen,
  },
  {
    id: 'my-files',
    target: 'my-files',
    eyebrow: 'Step 4 of 5 · Try it',
    title: 'Upload your own PDFs',
    description:
      'Click My PDFs to upload textbooks, notes, or research papers to your private cloud vault and read with NeuroAI.',
    actionLabel: 'Click "My PDFs" to continue',
    icon: FileText,
  },
  {
    id: 'profile',
    target: 'profile',
    eyebrow: 'Step 5 of 5 · Finish',
    title: 'Your Profile & Purchases',
    description:
      'Click your Profile button to view saved books, purchases, highlights, storage usage, and Premium plans.',
    actionLabel: 'Click your Profile to finish',
    icon: User,
  },
];

function findVisibleTarget(targetName) {
  if (!targetName) return null;
  const nodes = document.querySelectorAll(`[data-tour="${targetName}"]`);
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity || '1') > 0
    ) {
      return el;
    }
  }
  return null;
}

export default function OnboardingTour({ isOpen, onClose, onNavigate }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const step = TOUR_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const advanceStep = useCallback(
    (navigate = false) => {
      if (stepIndex >= TOUR_STEPS.length - 1) {
        onClose?.();
        return;
      }
      const next = stepIndex + 1;
      if (navigate) {
        const nextId = TOUR_STEPS[next].id;
        if (nextId === 'library') onNavigate?.('library');
        else if (nextId === 'my-files') onNavigate?.('my-files');
        else if (nextId === 'home') onNavigate?.('home');
      }
      setStepIndex(next);
    },
    [stepIndex, onClose, onNavigate]
  );

  const goBack = useCallback(() => {
    if (stepIndex <= 0) return;
    const prev = stepIndex - 1;
    const prevId = TOUR_STEPS[prev].id;
    if (prevId === 'library') onNavigate?.('library');
    else if (prevId === 'my-files') onNavigate?.('my-files');
    else if (prevId === 'home') onNavigate?.('home');
    setStepIndex(prev);
  }, [stepIndex, onNavigate]);

  // Reset to step 0 when opened & support Escape key
  useEffect(() => {
    if (!isOpen) return;
    setStepIndex(0);
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Measure the real highlighted element & attach real click listener so users interact directly
  useLayoutEffect(() => {
    if (!isOpen) {
      setTargetRect(null);
      return;
    }

    const updateRect = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = findVisibleTarget(step.target);
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: r.top,
        left: r.left,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      });
    };

    updateRect();
    const rafId = window.requestAnimationFrame(updateRect);
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);

    const el = findVisibleTarget(step.target);
    let advanceTimer = null;
    const handleRealClick = () => {
      // Let the button's real navigation/drawer action happen immediately, then advance the tour
      if (stepIndex >= TOUR_STEPS.length - 1) {
        advanceTimer = window.setTimeout(() => onClose?.(), 120);
      } else {
        advanceTimer = window.setTimeout(() => {
          setStepIndex((prev) => (prev === stepIndex ? prev + 1 : prev));
        }, 220);
      }
    };

    if (el) {
      el.addEventListener('click', handleRealClick);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      if (advanceTimer) window.clearTimeout(advanceTimer);
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
      if (el) {
        el.removeEventListener('click', handleRealClick);
      }
    };
  }, [isOpen, step.target, stepIndex, onClose]);

  if (!isOpen) return null;

  const Icon = step.icon;
  const pad = 6;

  // Step 1 (Welcome) or fallback if no target visible
  if (!step.target || !targetRect) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-tour-title"
        className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 sm:p-6"
      >
        <div className="w-full max-w-[430px] rounded-3xl overflow-hidden bg-white border border-[#E6E2F0] shadow-[0_24px_64px_rgba(15,12,32,0.4)]">
          <div className={`relative bg-gradient-to-br ${step.accent || 'from-[#17132A] via-[#2B2058] to-[#4B3AE8]'} px-6 pt-6 pb-7 text-white`}>
            <button
              type="button"
              onClick={onClose}
              aria-label="Skip tutorial"
              className="absolute right-4 top-4 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3.5">
              {step.useMascot ? (
                <div className="w-12 h-12 rounded-2xl overflow-hidden ring-2 ring-white/25 shadow-md flex-shrink-0">
                  <img
                    src="/neuroai-purple-icon.png"
                    alt="NeuroReader"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center flex-shrink-0">
                  <Icon className="w-6 h-6 text-white" />
                </div>
              )}
              <div className="min-w-0">
                <span className="inline-block text-[10px] font-bold uppercase tracking-[0.14em] text-white/80">
                  {step.eyebrow}
                </span>
                <h2
                  id="onboarding-tour-title"
                  className="font-editorial text-xl sm:text-2xl font-bold leading-tight mt-0.5"
                >
                  {step.title}
                </h2>
              </div>
            </div>
          </div>

          <div className="px-6 py-5 space-y-4">
            <p className="text-sm text-[#3F3F46] leading-relaxed">{step.description}</p>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="text-xs font-semibold text-[#6E687A] hover:text-[#141416] px-2 py-2 cursor-pointer"
              >
                Skip tour
              </button>
              <button
                type="button"
                onClick={() => advanceStep(false)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#4B3AE8] hover:bg-[#3A2AD9] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
              >
                <span>{isFirst ? 'Start interactive tour' : isLast ? 'Finish' : 'Next'}</span>
                {!isLast && <ArrowRight className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Spotlight cutout coordinates
  const cutTop = Math.max(0, targetRect.top - pad);
  const cutLeft = Math.max(0, targetRect.left - pad);
  const cutRight = Math.min(viewport.w, targetRect.right + pad);
  const cutBottom = Math.min(viewport.h, targetRect.bottom + pad);
  const cutWidth = Math.max(0, cutRight - cutLeft);
  const cutHeight = Math.max(0, cutBottom - cutTop);

  // Place tooltip below if target is in upper half, above if target is near bottom (mobile nav)
  const isNearBottom = targetRect.bottom > viewport.h * 0.65;
  const cardWidth = Math.min(340, viewport.w - 24);
  const centerX = targetRect.left + targetRect.width / 2;
  const cardLeft = Math.max(12, Math.min(viewport.w - cardWidth - 12, centerX - cardWidth / 2));
  const arrowLeft = Math.max(20, Math.min(cardWidth - 20, centerX - cardLeft));

  const tooltipStyle = isNearBottom
    ? {
        width: `${cardWidth}px`,
        left: `${cardLeft}px`,
        bottom: `${viewport.h - cutTop + 14}px`,
      }
    : {
        width: `${cardWidth}px`,
        left: `${cardLeft}px`,
        top: `${cutBottom + 14}px`,
      };

  return (
    <div className="fixed inset-0 z-[80] pointer-events-none" aria-live="polite">
      {/* 4 dark overlay panels surrounding the real button — leaves the target 100% clickable! */}
      <div
        className="fixed bg-black/55 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
        style={{ top: 0, left: 0, right: 0, height: `${cutTop}px` }}
      />
      <div
        className="fixed bg-black/55 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
        style={{ top: `${cutBottom}px`, left: 0, right: 0, bottom: 0 }}
      />
      <div
        className="fixed bg-black/55 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
        style={{ top: `${cutTop}px`, left: 0, width: `${cutLeft}px`, height: `${cutHeight}px` }}
      />
      <div
        className="fixed bg-black/55 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
        style={{
          top: `${cutTop}px`,
          left: `${cutRight}px`,
          right: 0,
          height: `${cutHeight}px`,
        }}
      />

      {/* Glowing pulsing ring around the real clickable target */}
      <div
        className="fixed rounded-full pointer-events-none border-2 border-[#6D5BFF] shadow-[0_0_0_4px_rgba(75,58,232,0.28),0_0_24px_rgba(109,91,255,0.65)] animate-pulse transition-all duration-200"
        style={{
          top: `${cutTop}px`,
          left: `${cutLeft}px`,
          width: `${cutWidth}px`,
          height: `${cutHeight}px`,
        }}
      />

      {/* Anchored Coachmark Tooltip Card */}
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-tour-title"
        style={tooltipStyle}
        className="fixed pointer-events-auto rounded-2xl bg-white border border-[#E2DCF2] shadow-[0_20px_50px_rgba(15,12,32,0.38)] p-4 transition-all duration-200"
      >
        {/* Caret arrow pointing to the highlighted link */}
        <div
          style={{ left: `${arrowLeft}px` }}
          className={`absolute -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-white border-[#E2DCF2] ${
            isNearBottom ? '-bottom-[7px] border-r border-b' : '-top-[7px] border-l border-t'
          }`}
        />

        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#EEF0FF] text-[#4B3AE8] flex items-center justify-center flex-shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#4B3AE8]">
                {step.eyebrow}
              </p>
              <h2
                id="onboarding-tour-title"
                className="font-editorial text-base font-bold text-[#141416] leading-tight"
              >
                {step.title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Skip tutorial"
            className="w-7 h-7 rounded-full text-[#7C7589] hover:bg-[#F3F1F8] hover:text-[#141416] flex items-center justify-center flex-shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="text-[13px] text-[#484354] leading-relaxed mt-2.5">{step.description}</p>

        {step.actionLabel && (
          <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-[#F4F1FF] border border-[#DFD8FA] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#4B3AE8]">
            <MousePointerClick className="w-3.5 h-3.5 flex-shrink-0" />
            <span>{step.actionLabel}</span>
          </div>
        )}

        {/* Progress dots */}
        <div className="flex items-center justify-center gap-1.5 mt-3">
          {TOUR_STEPS.map((s, idx) => (
            <span
              key={s.id}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIndex ? 'w-5 bg-[#4B3AE8]' : 'w-1.5 bg-[#DDD8EA]'
              }`}
            />
          ))}
        </div>

        {/* Footer controls */}
        <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-[#F1EEF7]">
          <button
            type="button"
            onClick={onClose}
            className="text-[11.5px] font-semibold text-[#756F82] hover:text-[#141416] px-1 py-1 cursor-pointer"
          >
            Skip
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={goBack}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[#E0DCEB] bg-white hover:bg-[#F5F3FA] text-[11.5px] font-semibold text-[#3F3F46] cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => advanceStep(true)}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#4B3AE8] hover:bg-[#3A2AD9] text-white text-[11.5px] font-bold shadow-xs transition-colors cursor-pointer"
            >
              <span>{isLast ? 'Done' : 'Next'}</span>
              {!isLast && <ArrowRight className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
