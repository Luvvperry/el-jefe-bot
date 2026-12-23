import { RateLimiter } from '../utils/rateLimit';

/** Un rate limiter global por usuario+comando: 10 comandos por minuto. */
export const commandRateLimiter = new RateLimiter(10, 60_000);

/** Limpieza periódica de buckets viejos. */
setInterval(() => commandRateLimiter.cleanup(), 5 * 60_000).unref();
