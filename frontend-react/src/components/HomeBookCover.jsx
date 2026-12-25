import React, { useState, useEffect, useRef } from 'react';

const COVER_IDS = new Set([
  'atomic-habits',
  'mountain-is-you',
  'deep-work',
  'psychology-of-money',
  'creative-act',
  'four-thousand-weeks',
  'midnight-library',
  'pride-and-prejudice',
  'alice-in-wonderland',
  'garden-of-hours',
  'quiet-mind-method',
  'stars-over-water',
  'curious-atom',
  'letters-young-reader',
  'slow-mornings',
  'maps-small-places',
  'patient-builder',
  'sleep-simply',
  'words-in-color',
  'gentle-focus-workbook',
  'notes-on-kindness',
]);

export default function HomeBookCover({
  bookId,
  coverUrl = null,
  title = '',
  author = '',
  className = '',
  aspectClass = 'aspect-[3/4]',
}) {
  const src = coverUrl || (COVER_IDS.has(bookId) ? `./covers/${bookId}.jpg` : null);
  // 3 explicit states: 'loading' | 'loaded' | 'error'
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
    return (
      <div
        className={`relative ${aspectClass} w-full rounded-xl bg-gradient-to-br from-[#EFECE6] to-[#DFD9CE] border border-[#DBD5C9] flex flex-col justify-between p-3.5 select-none ${className}`}
      >
        <span className="text-xs font-bold leading-snug line-clamp-3 text-[#1E1D24]">{title}</span>
        {author && (
          <span className="text-[10px] tracking-wider uppercase text-[#6B665F] font-semibold truncate">
            {author}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative ${aspectClass} w-full rounded-xl overflow-hidden bg-[#ECE8E0] border border-[#E7E3DC] select-none ${className}`}
    >
      {/* 1. Loading State: Animated Skeleton */}
      {status === 'loading' && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-gradient-to-br from-[#E9E5DC] via-[#F4F1EA] to-[#E2DDD2] flex flex-col justify-end p-3 gap-2"
        >
          <div className="h-2.5 w-3/4 rounded-full bg-white/70" />
          <div className="h-2 w-1/2 rounded-full bg-white/60" />
        </div>
      )}

      {/* 2. Loaded State: Actual Cover */}
      <img
        ref={imgRef}
        src={src}
        alt={`${title}${author ? ` by ${author}` : ''}`}
        loading="lazy"
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`w-full h-full object-cover transition-opacity duration-300 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
