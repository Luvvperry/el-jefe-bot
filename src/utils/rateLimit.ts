/** Rate limiting en memoria: por usuario y por comando. */

interface Bucket {
  count: number;
  windowStart: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxCalls: number,
    private readonly windowMs: number,
  ) {}

  /** true si la llamada está permitida; false si se pasó del límite. */
  allow(key: string): boolean {
    const now = Date.now();
    const b = this.buckets.get(key);
    if (!b || now - b.windowStart >= this.windowMs) {
      this.buckets.set(key, { count: 1, windowStart: now });
      return true;
    }
    if (b.count >= this.maxCalls) return false;
    b.count += 1;
    return true;
  }

  /** Limpia buckets viejos (llamar de vez en cuando). */
  cleanup(): void {
    const now = Date.now();
    for (const [k, b] of this.buckets) {
      if (now - b.windowStart > this.windowMs * 2) this.buckets.delete(k);
    }
  }
}

/** Límite simple por usuario para la IA: N llamadas por hora. */
export class HourlyLimiter {
  private calls = new Map<string, number[]>();

  constructor(private readonly maxPerHour: number) {}

  allow(key: string): boolean {
    const now = Date.now();
    const hourAgo = now - 60 * 60 * 1000;
    const list = (this.calls.get(key) ?? []).filter((t) => t > hourAgo);
    if (list.length >= this.maxPerHour) {
      this.calls.set(key, list);
      return false;
    }
    list.push(now);
    this.calls.set(key, list);
    return true;
  }
}
