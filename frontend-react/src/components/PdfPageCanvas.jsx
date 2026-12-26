import React, { useEffect, useRef, useState } from 'react';

/**
 * Renders a real PDF page from a loaded PDF.js document onto a high-DPI canvas.
 * Cancels in-flight renders when pageNumber or scale changes to prevent flicker.
 */
export default function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom = 100,
  className = '',
  onPageText,
}) {
  const canvasRef = useRef(null);
  const wrapperRef = useRef(null);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState(null);

  useEffect(() => {
    if (!pdfDoc || !pageNumber || pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      return undefined;
    }

    let cancelled = false;
    let renderTask = null;

    const renderPage = async () => {
      setRendering(true);
      setRenderError(null);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        // Measure container width so the PDF fits cleanly inside the book sheet
        const containerWidth = wrapperRef.current?.clientWidth || 460;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.max(0.4, (containerWidth / baseViewport.width) * (zoom / 100));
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

        // Extract plain text for the Reading assistant context
        if (typeof onPageText === 'function') {
          try {
            const textContent = await page.getTextContent();
            if (!cancelled) {
              const joined = textContent.items
                .map((item) => item.str || '')
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              onPageText(pageNumber, joined);
            }
          } catch {
            // Non-fatal: page still rendered cleanly
          }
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
          // ignore cancellation errors
        }
      }
    };
  }, [pdfDoc, pageNumber, zoom, onPageText]);

  return (
    <div
      ref={wrapperRef}
      className={`relative w-full min-h-[380px] flex items-start justify-center bg-[#FAF5EA] overflow-x-auto ${className}`}
    >
      {rendering && (
        <div
          aria-hidden="true"
          className="absolute inset-4 rounded-lg animate-pulse bg-gradient-to-br from-[#EDE7DA] via-[#F7F2E8] to-[#E5DFD0]"
        />
      )}
      {renderError ? (
        <div className="p-8 text-center text-xs text-[#6E6D67]">{renderError}</div>
      ) : (
        <canvas
          ref={canvasRef}
          className={`block mx-auto max-w-full h-auto transition-opacity duration-200 ${
            rendering ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
    </div>
  );
}
