// Rate-limited JSON/binary fetching for the offline catalog pipeline.
// Each upstream service gets its own limiter so one slow API never starves
// another, and every request retries transient failures with backoff.

export const USER_AGENT = 'Articol-Pipeline/1.0';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 6;

export class HttpError extends Error {
  constructor(message, status, retryable) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryable = retryable;
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Serialises request starts so they are at least `intervalMs` apart. */
export class RateLimiter {
  constructor(intervalMs, { now = () => Date.now(), wait = sleep } = {}) {
    this.intervalMs = intervalMs;
    this.now = now;
    this.wait = wait;
    this.nextSlot = 0;
  }

  async acquire() {
    const current = this.now();
    const slot = Math.max(current, this.nextSlot);
    this.nextSlot = slot + this.intervalMs;
    if (slot > current) await this.wait(slot - current);
  }

  /** Pushes every future slot back, e.g. after a quota response. */
  penalize(ms) {
    this.nextSlot = Math.max(this.nextSlot, this.now() + ms);
  }
}

// Intervals: Deezer ~50 req/5 s (we use ~8/s), iTunes ~20/min,
// MusicBrainz 1/s, ListenBrainz is generous but we stay polite.
export const limiters = {
  deezer: new RateLimiter(125),
  itunes: new RateLimiter(3200),
  musicbrainz: new RateLimiter(1100),
  listenbrainz: new RateLimiter(500),
  artwork: new RateLimiter(40),
};

function backoff(attempt) {
  return Math.min(60_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
}

async function fetchWithTimeout(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches JSON through a limiter. Retries network errors, 429 and 5xx.
 * Deezer reports its quota inside a 200 body ({error:{code:4}}), so a
 * `bodyError` hook can classify such payloads as retryable.
 */
export async function fetchJson(url, { limiter, init = {}, bodyError } = {}) {
  let lastError;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (limiter) await limiter.acquire();
    try {
      const response = await fetchWithTimeout(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init.headers || {}) },
      });
      if (response.status === 404) throw new HttpError(`404 ${url}`, 404, false);
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt);
        limiter?.penalize(wait);
        throw new HttpError(`HTTP ${response.status} ${url}`, response.status, true);
      }
      if (!response.ok) throw new HttpError(`HTTP ${response.status} ${url}`, response.status, false);
      const body = await response.json();
      const classified = bodyError?.(body);
      if (classified) {
        if (classified.retryable) limiter?.penalize(backoff(attempt));
        throw new HttpError(`${classified.message} ${url}`, 200, classified.retryable);
      }
      return body;
    } catch (error) {
      lastError = error;
      const retryable = error instanceof HttpError ? error.retryable : true; // network/abort
      if (!retryable || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(backoff(attempt));
    }
  }
  throw lastError;
}

/** Downloads a binary body (artwork) with the same retry policy. */
export async function fetchBuffer(url, { limiter } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (limiter) await limiter.acquire();
    try {
      const response = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT } });
      if (response.status === 404 || response.status === 403) {
        throw new HttpError(`HTTP ${response.status} ${url}`, response.status, false);
      }
      if (!response.ok) throw new HttpError(`HTTP ${response.status} ${url}`, response.status, true);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      const retryable = error instanceof HttpError ? error.retryable : true;
      if (!retryable || attempt === 3) throw error;
      await sleep(backoff(attempt));
    }
  }
  throw lastError;
}

/** Runs `worker` over `items` with bounded concurrency. */
export async function mapConcurrent(items, concurrency, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}
