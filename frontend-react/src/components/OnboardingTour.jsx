import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  FileText,
  Sparkles,
  X,
} from 'lucide-react';

const TOUR_STEPS = [
  {
    id: 'welcome',
    eyebrow: 'Quick tour · 1 of 5',
    title: 'Welcome to NeuroReader',
    description:
      'Your calm, inclusive digital library with dyslexia-friendly fonts, read-aloud audio, and a built-in AI reading companion.',
    tip: 'Use the arrow buttons below or press Esc anytime to skip.',
    icon: Sparkles,
    useMascot: true,
    accent: 'from-[#17132A] via-[#2B2058] to-[#4B3AE8]',
  },
  {
    id: 'discover',
    eyebrow: 'Quick tour · 2 of 5',
    title: 'Discover trending books',
    description:
      'Tap "Discover" in the top bar (or bottom menu on mobile) to browse trending reads, free classics, and popular picks.',
    tip: 'Click any book card to view details, reader comments, or open it.',
    icon: Compass,
    navHint: 'Discover',
    accent: 'from-[#14182E] via-[#24245C] to-[#4B3AE8]',
  },
  {
    id: 'library',
    eyebrow: 'Quick tour · 3 of 5',
    title: 'Explore My Library',
    description:
      'Open "My Library" to browse the full catalog, filter by genre, price, or reading time, and switch between All titles and Owned books.',
    tip: 'Use the Filters button to quickly narrow down books you love.',
    icon: BookOpen,
    navHint: 'My Library',
    accent: 'from-[#22163D] via-[#3B2166] to-[#5B38D6]',
  },
  {
    id: 'pdfs',
    eyebrow: 'Quick tour · 4 of 5',
    title: 'Upload your own PDFs',
    description:
      'Go to "My PDFs" to upload textbooks, notes, or research papers to your private cloud vault and read them on any device.',
    tip: 'Every file you upload is private to your account only.',
    icon: FileText,
    navHint: 'My PDFs',
    accent: 'from-[#0E2620] via-[#153B30] to-[#1D6B4B]',
  },
  {
    id: 'reader',
    eyebrow: 'Quick tour · 5 of 5',
    title: 'Read & chat with NeuroAI',
    description:
      'Inside any book, open Settings for dark mode, Book view / Single page, Zoom, and Read aloud. Highlight text to save or ask NeuroAI!',
    tip: 'On mobile, tap the floating "Ask me" button anytime while reading.',
    icon: Sparkles,
    useMascot: true,
    accent: 'from-[#17132A] via-[#2E2060] to-[#5B38D6]',
  },
];

export default function OnboardingTour({ isOpen, onClose, onNavigate }) {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setStepIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const step = TOUR_STEPS[stepIndex];
  const Icon = step.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const handleNext = () => {
    if (isLast) {
      onClose?.();
      return;
    }
    const next = stepIndex + 1;
    setStepIndex(next);
    if (TOUR_STEPS[next].id === 'library') onNavigate?.('library');
    else if (TOUR_STEPS[next].id === 'pdfs') onNavigate?.('my-files');
    else if (TOUR_STEPS[next].id === 'discover') onNavigate?.('home');
  };

  const handlePrev = () => {
    if (isFirst) return;
    const prev = stepIndex - 1;
    setStepIndex(prev);
    if (TOUR_STEPS[prev].id === 'library') onNavigate?.('library');
    else if (TOUR_STEPS[prev].id === 'pdfs') onNavigate?.('my-files');
    else if (TOUR_STEPS[prev].id === 'discover') onNavigate?.('home');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-tour-title"
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 sm:p-6"
    >
      <div className="w-full max-w-[440px] rounded-3xl overflow-hidden bg-white border border-[#E6E2F0] shadow-[0_24px_64px_rgba(15,12,32,0.4)]">
        {/* Top Gradient Visual Header */}
        <div className={`relative bg-gradient-to-br ${step.accent} px-6 pt-6 pb-7 text-white`}>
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
              {step.navHint && (
                <span className="ml-2 inline-block px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-semibold text-white">
                  {step.navHint}
                </span>
              )}
              <h2
                id="onboarding-tour-title"
                className="font-editorial text-xl sm:text-2xl font-bold leading-tight mt-0.5"
              >
                {step.title}
              </h2>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          <p className="text-sm text-[#3F3F46] leading-relaxed">{step.description}</p>

          <div className="rounded-xl bg-[#F5F3FA] border border-[#E6E0F4] px-3.5 py-2.5 text-xs font-medium text-[#4B3AE8]">
            💡 {step.tip}
          </div>

          {/* Progress Dots */}
          <div className="flex items-center justify-center gap-1.5 pt-1">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${idx + 1}: ${s.title}`}
                onClick={() => setStepIndex(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIndex ? 'w-6 bg-[#4B3AE8]' : 'w-1.5 bg-[#D8D3E6] hover:bg-[#B8AFD6]'
                }`}
              />
            ))}
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-semibold text-[#6E687A] hover:text-[#141416] px-2 py-2 cursor-pointer"
            >
              Skip tour
            </button>

            <div className="flex items-center gap-2">
              {!isFirst && (
                <button
                  type="button"
                  onClick={handlePrev}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full border border-[#E0DCEB] bg-white hover:bg-[#F5F3FA] text-xs font-semibold text-[#3F3F46] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#4B3AE8] hover:bg-[#3A2AD9] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
              >
                <span>{isLast ? 'Start reading' : 'Next'}</span>
                {!isLast && <ArrowRight className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
