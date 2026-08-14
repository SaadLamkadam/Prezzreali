import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocale } from '@/lib/i18n/LocaleContext';

// Curated keyword pool — categories Malta shoppers actually search for.
// Mixed brands + product types + use cases; refreshes per page load.
const SUGGESTIONS = [
  'iPhone 17',
  'AirPods Pro',
  'Sony WH-1000XM6',
  'PlayStation 5',
  'Nintendo Switch',
  'Kindle Paperwhite',
  'Dyson V15',
  'Lego Technic',
  'Bose QuietComfort',
  'Samsung Galaxy S25',
  'iPad Air',
  'Nespresso Vertuo',
  'Philips Sonicare',
  'GoPro Hero 13',
  'MacBook Air M4',
  'Garmin Fenix',
  'Logitech MX Master 4',
  'Anker Power Bank',
  'Kenwood Chef',
  'Tefal Actifry',
];

// Deterministic shuffle — same seed → same order. Lets us pick a daily set
// that's stable for every visitor on the same UTC day, so a returning user
// sees the same homepage instead of a fresh slot-machine spin every visit.
function pickDeterministic<T>(arr: T[], n: number, seed: number): T[] {
  const copy = [...arr];
  let s = seed | 0;
  for (let i = copy.length - 1; i > 0; i--) {
    // xorshift32 — cheap, deterministic, plenty random for a UI shuffle
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    const j = Math.abs(s) % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

function dayOfYearSeed(d = new Date()): number {
  // YYYYMMDD as a numeric seed — rotates picks once per UTC day
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

interface SearchSuggestionsProps {
  count?: number;
  className?: string;
}

export function SearchSuggestions({ count = 6, className }: SearchSuggestionsProps) {
  const { t } = useLocale();
  const navigate = useNavigate();
  // Stable per UTC day. Returning users see the same suggestions until midnight UTC,
  // which is far better continuity than re-rolling on every mount.
  const picks = useMemo(() => pickDeterministic(SUGGESTIONS, count, dayOfYearSeed()), [count]);

  return (
    <div className={className}>
      <div className="mb-3">
        <span className="label-eyebrow">{t('compare.suggestionsLabel')}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {picks.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => navigate(`/compare?q=${encodeURIComponent(q)}`)}
            className="px-3 py-1.5 text-sm bg-secondary/70 hover:bg-secondary/80 text-foreground/80 hover:text-foreground rounded-full border border-border/60 hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all cursor-pointer"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}
