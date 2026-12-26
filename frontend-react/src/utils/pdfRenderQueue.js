/**
 * Priority-based PDF page rendering queue.
 * Ensures Page 1 & Page 2 render concurrently and immediately on open,
 * limits simultaneous canvas renders to prevent UI stalls/OOM on large PDFs,
 * and prioritizes currently visible pages during fast scrolling or jumps.
 */

export const RENDER_PRIORITY = {
  VISIBLE: 100,
  INITIAL_TWO: 90,
  NEARBY: 60,
  APPROACHING: 30,
  BACKGROUND: 10,
};

class PdfRenderQueue {
  constructor(maxConcurrent = 2) {
    this.maxConcurrent = maxConcurrent;
    this.activeCount = 0;
    this.queue = [];
    this.pendingKeys = new Map();
  }

  enqueue(key, priority, runFn) {
    // Deduplicate identical pending jobs and boost priority if higher
    const existing = this.pendingKeys.get(key);
    if (existing) {
      if (priority > existing.priority) {
        existing.priority = priority;
        this.queue.sort((a, b) => b.priority - a.priority);
      }
      return existing.promise;
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const job = {
      key,
      priority,
      runFn,
      cancelled: false,
      resolve: resolveFn,
      reject: rejectFn,
      promise,
    };

    this.pendingKeys.set(key, job);
    this.queue.push(job);
    this.queue.sort((a, b) => b.priority - a.priority);
    this._drain();
    return promise;
  }

  cancel(key) {
    const job = this.pendingKeys.get(key);
    if (job) {
      job.cancelled = true;
      this.pendingKeys.delete(key);
      this.queue = this.queue.filter((j) => j.key !== key);
      job.resolve(false);
    }
  }

  clearAll() {
    this.queue.forEach((j) => {
      j.cancelled = true;
      j.resolve(false);
    });
    this.queue = [];
    this.pendingKeys.clear();
  }

  _drain() {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift();
      this.pendingKeys.delete(job.key);
      if (job.cancelled) {
        job.resolve(false);
        continue;
      }
      this.activeCount += 1;
      Promise.resolve()
        .then(() => (job.cancelled ? false : job.runFn()))
        .then((res) => job.resolve(res))
        .catch((err) => job.reject(err))
        .finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1);
          this._drain();
        });
    }
  }
}

export const pdfRenderQueue = new PdfRenderQueue(2);

/**
 * Lightweight performance tracker using performance.now() (never logs URLs or secrets).
 */
export function createPdfPerfTracker() {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const marks = {};
  return {
    mark(name) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      marks[name] = Math.round(now - start);
      if (typeof console !== 'undefined' && console.debug) {
        console.debug(`[PDF Perf] ${name}: ${marks[name]}ms`);
      }
      return marks[name];
    },
    getMetrics() {
      return { ...marks };
    },
  };
}
