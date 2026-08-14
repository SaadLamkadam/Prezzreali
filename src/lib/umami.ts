/**
 * Umami Cloud event tracking helper.
 *
 * Umami is cookieless and GDPR-clean — no consent banner needed.
 * Script is loaded in index.html. This module exposes typed wrappers
 * around window.umami.track() and no-ops safely if the script hasn't
 * loaded or the call site runs on the server.
 */

type UmamiEventData = Record<string, string | number | boolean | null | undefined>;

interface UmamiGlobal {
  track: (eventName: string, data?: UmamiEventData) => void;
}

function getUmami(): UmamiGlobal | null {
  if (typeof window === 'undefined') return null;
  const u = (window as unknown as { umami?: UmamiGlobal }).umami;
  if (!u || typeof u.track !== 'function') return null;
  return u;
}

function track(eventName: string, data?: UmamiEventData): void {
  const u = getUmami();
  if (!u) return;
  try {
    u.track(eventName, data);
  } catch {
    // Never let analytics break the app
  }
}

export const umami = {
  search(query: string): void {
    track('Search', { query });
  },
  productView(asin: string): void {
    track('Product View', { asin });
  },
  amazonClick(marketplace: string, asin: string): void {
    track('Amazon Click', { marketplace, asin });
  },
  compare(query: string): void {
    track('Compare', { query });
  },
};
