import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { pdfRenderQueue, RENDER_PRIORITY } from '../utils/pdfRenderQueue';

/**
 * Renders a real PDF page from a loaded PDF.js document onto a high-DPI canvas (DPR max 2),
 * using a shared priority queue so Page 1 & Page 2 paint concurrently and immediately.
 * Defers TextLayer & text extraction until after the visual canvas paints.
 * Releases offscreen canvas memory when scrolled far away in continuous mode.
 */
export default function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom = 100,
  maxHeight = 0,
  lazy = false,
  priority = RENDER_PRIORITY.VISIBLE,
  darkMode = false,
  pauseResize = false,
  className = '',
  onPageText,
  onPageRendered,
}) {
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const wrapperRef = useRef(null);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState(null);
  const [inView, setInView] = useState(!lazy);
  const [containerWidth, setContainerWidth] = useState(0);

  // Lazy rendering observer for continuous scroll mode + memory release for distant pages
  useEffect(() => {
    if (!lazy) {
      setInView(true);
      return undefined;
    }
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        setInView(visible);
        if (!visible && canvasRef.current) {
          // Release GPU/canvas backing store for distant offscreen pages
          canvasRef.current.width = 0;
          canvasRef.current.height = 0;
          if (textLayerRef.current) textLayerRef.current.innerHTML = '';
          setRendering(true);
        }
      },
      { rootMargin: '900px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy]);

  const pauseResizeRef = useRef(pauseResize);
  useEffect(() => {
    pauseResizeRef.current = pauseResize;
    if (!pauseResize && wrapperRef.current) {
      const w = wrapperRef.current.clientWidth || 0;
      if (w > 0) setContainerWidth(w);
    }
  }, [pauseResize]);

  // Track container width on browser resize / fullscreen toggle
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return undefined;
    const updateWidth = () => {
      if (pauseResizeRef.current) return;
      setContainerWidth(el.clientWidth || 0);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }
    const ro = new ResizeObserver(() => updateWidth());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !pdfDoc || !pageNumber || pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      return undefined;
    }

    let cancelled = false;
    let renderTask = null;
    let textLayerInstance = null;
    let deferredTimer = null;
    const jobKey = `${pdfDoc.fingerprints?.[0] || 'doc'}:p${pageNumber}:z${zoom}`;
    const effectivePriority =
      pageNumber <= 2 ? Math.max(priority, RENDER_PRIORITY.INITIAL_TWO) : priority;

    setRendering(true);
    setRenderError(null);

    pdfRenderQueue.enqueue(jobKey, effectivePriority, async () => {
      if (cancelled) return false;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return false;

        const targetWidth = containerWidth || wrapperRef.current?.clientWidth || 460;
        const baseViewport = page.getViewport({ scale: 1 });
        const widthScale = targetWidth / baseViewport.width;
        const heightScale = maxHeight > 0 ? maxHeight / baseViewport.height : Infinity;
        const fitScale = Math.max(0.35, Math.min(widthScale, heightScale) * (zoom / 100));
        const dpr = Math.max(1.5, Math.min(window.devicePixelRatio || 1, 2));
        const viewport = page.getViewport({ scale: fitScale });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return false;

        const ctx = canvas.getContext('2d');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });

        await renderTask.promise;
        if (cancelled) return false;

        // Paint visual page IMMEDIATELY before running TextLayer or text extraction
        setRendering(false);
        const renderMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
        );
        if (typeof onPageRendered === 'function') {
          onPageRendered(pageNumber, renderMs);
        }

        // Defer TextLayer & text extraction so Page 1 & Page 2 never block each other
        const scheduleDeferred =
          typeof window.requestIdleCallback === 'function'
            ? (cb) => window.requestIdleCallback(cb, { timeout: 250 })
            : (cb) => window.setTimeout(cb, 0);

        deferredTimer = scheduleDeferred(async () => {
          if (cancelled) return;
          try {
            const textContent = await page.getTextContent();
            if (cancelled) return;

            const textLayerDiv = textLayerRef.current;
            if (textLayerDiv) {
              textLayerDiv.innerHTML = '';
              textLayerDiv.style.width = `${Math.floor(viewport.width)}px`;
              textLayerDiv.style.height = `${Math.floor(viewport.height)}px`;
              textLayerDiv.style.setProperty('--scale-factor', String(fitScale));

              if (typeof pdfjsLib.TextLayer === 'function') {
                textLayerInstance = new pdfjsLib.TextLayer({
                  textContentSource: textContent,
                  container: textLayerDiv,
                  viewport,
                });
                await textLayerInstance.render();
              }
            }

            if (typeof onPageText === 'function' && !cancelled) {
              const joined = textContent.items
                .map((item) => item.str || '')
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              onPageText(pageNumber, joined);
            }
          } catch {
            // Non-fatal: visual canvas already painted cleanly
          }
        });
        return true;
      } catch (err) {
        if (cancelled || err?.name === 'RenderingCancelledException') return false;
        setRenderError('Could not render this page.');
        setRendering(false);
        return false;
      }
    });

    return () => {
      cancelled = true;
      pdfRenderQueue.cancel(jobKey);
      if (deferredTimer !== null) {
        if (typeof window.cancelIdleCallback === 'function') {
          try {
            window.cancelIdleCallback(deferredTimer);
          } catch {
            clearTimeout(deferredTimer);
          }
        } else {
          clearTimeout(deferredTimer);
        }
      }
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
      if (textLayerInstance?.cancel) {
        try {
          textLayerInstance.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [inView, pdfDoc, pageNumber, zoom, maxHeight, containerWidth, priority, onPageText, onPageRendered]);

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className={`relative w-full min-h-[160px] overflow-x-auto ${
        darkMode ? 'bg-[#181920]' : 'bg-white'
      } ${className}`}
    >
      {rendering && (
        <div
          aria-hidden="true"
          className={`absolute inset-3 sm:inset-4 rounded-lg animate-pulse bg-gradient-to-br ${
            darkMode
              ? 'from-[#22242E] via-[#1C1E26] to-[#282A36]'
              : 'from-[#F1EDF7] via-[#FAF9FC] to-[#E9E4F1]'
          }`}
        />
      )}
      {renderError ? (
        <div className={`p-6 sm:p-8 text-center text-xs ${darkMode ? 'text-[#9A9AA6]' : 'text-[#6E687A]'}`}>
          {renderError}
        </div>
      ) : (
        <div className="w-max min-w-full flex justify-center">
          <div className="relative">
            <canvas
              ref={canvasRef}
              className={`block transition-opacity duration-200 ${
                zoom <= 100 ? 'max-w-full h-auto' : ''
              } ${
                darkMode ? 'invert-[0.92] hue-rotate-180 contrast-[1.08]' : 'contrast-[1.04]'
              } ${rendering ? 'opacity-0' : 'opacity-100'}`}
            />
            <div ref={textLayerRef} className="pdf-text-layer" />
          </div>
        </div>
      )}
    </div>
  );
}
