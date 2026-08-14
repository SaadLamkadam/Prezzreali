/**
 * Tiny client-side logger.
 *
 * Two reasons we don't call `console.*` directly any more:
 *   1. The Vite production build strips `console.*` via esbuild's `drop`
 *      option — but only at the lexical level. Library calls that go
 *      through this module survive that pass intact, so we can route
 *      them somewhere else later (Sentry, server beacon, etc.) without
 *      touching every call site.
 *   2. Centralising means we can silence noisy categories during tests
 *      and gate verbose output behind a single env flag.
 *
 * Levels mirror the standard ones; `debug` is no-op in production.
 */

const isDev = import.meta.env.DEV;

type LogFn = (message?: unknown, ...rest: unknown[]) => void;

interface Logger {
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

const noop: LogFn = () => undefined;

export const logger: Logger = {
  debug: isDev ? (...args) => console.debug(...args) : noop,
  info: isDev ? (...args) => console.info(...args) : noop,
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args),
};
