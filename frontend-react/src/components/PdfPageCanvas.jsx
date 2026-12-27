import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';

/**
 * Renders a real PDF page from a loaded PDF.js document onto a high-DPI canvas (DPR max 2),
 * overlays a selectable PDF.js TextLayer for highlighting & floating AI actions,
 * supports lazy rendering via IntersectionObserver, and cancels in-flight renders.
 */
export default function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom = 100,
  lazy = false,
  darkMode = false,
  pauseResize = false,
  className = '',
  onPageText,
}) {
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const wrapperRef = useRef(null);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState(null);
  const [inView, setInView] = useState(!lazy);
  const [containerWidth, setContainerWidth] = useState(0);

  // Lazy rendering observer for continuous scroll mode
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
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
        }
      },
      { rootMargin: '600px 0px' }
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

    const renderPage = async () => {
      setRendering(true);
      setRenderError(null);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const targetWidth = containerWidth || wrapperRef.current?.clientWidth || 460;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.max(0.4, (targetWidth / baseViewport.width) * (zoom / 100));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: fitScale });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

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
        if (cancelled) return;

        setRendering(false);

        // Render selectable PDF.js TextLayer aligned 1:1 with canvas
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
          // Non-fatal: canvas still rendered cleanly
        }
      } catch (err) {
        if (cancelled || err?.name === 'RenderingCancelledException') return;
        setRenderError('Could not render this page.');
        setRendering(false);
      }
    };

    renderPage();

    return () => {
      cancelled = true;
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
  }, [inView, pdfDoc, pageNumber, zoom, containerWidth, onPageText]);

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className={`relative w-full min-h-[180px] sm:min-h-[380px] overflow-x-auto ${
        darkMode ? 'bg-[#181920]' : 'bg-white'
      } ${className}`}
    >
      {rendering && (
        <div
          aria-hidden="true"
          className={`absolute inset-3 sm:inset-4 rounded-lg animate-pulse bg-gradient-to-br ${
            darkMode
              ? 'from-[#22242E] via-[#1C1E26] to-[#282A36]'
              : 'from-[#F3F4F6] via-[#FAFAFC] to-[#ECECF2]'
          }`}
        />
      )}
      {renderError ? (
        <div className={`p-6 sm:p-8 text-center text-xs ${darkMode ? 'text-[#9A9AA6]' : 'text-[#64606E]'}`}>
          {renderError}
        </div>
      ) : (
        <div className="w-max min-w-full flex justify-center">
          <div className="relative">
            <canvas
              ref={canvasRef}
              className={`block transition-opacity duration-200 ${
                darkMode ? 'invert-[0.9] hue-rotate-180' : ''
              } ${rendering ? 'opacity-0' : 'opacity-100'}`}
            />
            <div ref={textLayerRef} className="pdf-text-layer" />
          </div>
        </div>
      )}
    </div>
  );
}
