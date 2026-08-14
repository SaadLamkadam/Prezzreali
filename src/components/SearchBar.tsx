import { useState, useRef, useEffect, useCallback, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, AlertCircle, CheckCircle2, Shield, Loader2, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { canonicalizeAmazonInput } from '@/lib/amazonUrl';
import { productsApi } from '@/lib/api';
import { findCheapestAvailable, formatCategoryLabel } from '@/lib/products/helpers';
import { cn } from '@/lib/utils';
import { getExperimentAssignment } from '@/lib/experiments';
import { trackExperimentConversion, trackExperimentExposure } from '@/lib/analyticsTracker';
import type { Product } from '@/types/product';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface SearchBarProps {
  onSearch: (query: string, asin?: string, wasCleaned?: boolean) => void;
  initialQuery?: string;
  placeholder?: string;
  className?: string;
  isSubmitting?: boolean;
}

interface UrlStatus {
  type: 'none' | 'cleaned' | 'valid' | 'error';
  message: string;
}

const SUGGESTION_DEBOUNCE_MS = 250;
const SUGGESTION_LIMIT = 5;
const TITLE_TRUNCATE_LEN = 60;
const MIN_QUERY_LEN = 2;
const RECENT_KEY = 'prz_recent_searches';
const RECENT_MAX = 5;

function readRecent(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string').slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function writeRecent(items: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, RECENT_MAX)));
  } catch {
    /* localStorage unavailable; ignore */
  }
}

function pushRecent(term: string): string[] {
  const trimmed = term.trim();
  if (!trimmed) return readRecent();
  const existing = readRecent().filter((t) => t.toLowerCase() !== trimmed.toLowerCase());
  const next = [trimmed, ...existing].slice(0, RECENT_MAX);
  writeRecent(next);
  return next;
}

function clearRecent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
}

function truncateTitle(title: string): string {
  if (title.length <= TITLE_TRUNCATE_LEN) return title;
  return title.slice(0, TITLE_TRUNCATE_LEN - 1) + '…';
}

export function SearchBar({
  onSearch,
  initialQuery = '',
  placeholder,
  className,
  isSubmitting = false,
}: SearchBarProps) {
  const { t } = useLocale();
  const effectivePlaceholder = placeholder ?? t('search.placeholder');
  const [query, setQuery] = useState(initialQuery);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);
  const [urlStatus, setUrlStatus] = useState<UrlStatus>({ type: 'none', message: '' });
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [ctaExperiment] = useState(() => getExperimentAssignment('search_cta_copy'));
  const wrapperRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<number | null>(null);
  const reqIdRef = useRef(0);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const [isFocused, setIsFocused] = useState(false);
  const navigate = useNavigate();
  const listboxId = useId();
  // "Find Cheapest Price" overpromises: the system cannot guarantee market-wide cheapest
  // when coverage or delivery verification is partial. All CTA variants use truthful copy.
  const buttonLabel = t('search.button');

  useEffect(() => {
    trackExperimentExposure(ctaExperiment.experiment, ctaExperiment.variant, 'search_bar_cta');
  }, [ctaExperiment.experiment, ctaExperiment.variant]);

  // Close suggestions on outside click
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  function fetchSuggestions(q: string) {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (q.length < MIN_QUERY_LEN || q.includes('amazon.') || /^[A-Z0-9]{10}$/i.test(q.trim())) {
      setSuggestions([]);
      return;
    }
    debounceRef.current = window.setTimeout(async () => {
      const myReqId = ++reqIdRef.current;
      setIsFetching(true);
      try {
        const catalogResults = await productsApi.list({ q, limit: SUGGESTION_LIMIT });
        if (myReqId === reqIdRef.current) {
          setSuggestions(catalogResults.slice(0, SUGGESTION_LIMIT));
          setActiveIdx(-1);
        }
      } catch {
        if (myReqId === reqIdRef.current) setSuggestions([]);
      } finally {
        if (myReqId === reqIdRef.current) setIsFetching(false);
      }
    }, SUGGESTION_DEBOUNCE_MS);
  }

  const handleInputChange = (value: string) => {
    setQuery(value);
    setShowSuggestions(true);

    if (value.includes('amazon.')) {
      const result = canonicalizeAmazonInput(value);
      if (!result.success && result.error) {
        setUrlStatus({ type: 'error', message: result.error });
      } else if (result.originalWasPolluted) {
        setUrlStatus({ type: 'cleaned', message: t('search.urlCleaned', { asin: result.asin || '' }) });
      } else if (result.asin) {
        setUrlStatus({ type: 'valid', message: t('search.asinDetected', { asin: result.asin || '' }) });
      }
    } else if (value.length >= 10 && /^[A-Z0-9]{10}$/i.test(value.trim())) {
      setUrlStatus({ type: 'valid', message: `Product: ${value.trim().toUpperCase()}` });
    } else {
      setUrlStatus({ type: 'none', message: '' });
    }

    fetchSuggestions(value.trim());
  };

  const submitQuery = (q: string) => {
    const trimmed = q.trim();

    // Mirror the backend validator (validateQuery in backend/src/routes/search.js)
    // so the user never wastes a round-trip on an obviously invalid query —
    // single-character / emoji-only / HTML-tag inputs got turned into
    // expensive scrapes before this guard.
    if (trimmed.length < MIN_QUERY_LEN) {
      setUrlStatus({ type: 'error', message: t('search.minLength') });
      return;
    }
    if (/[<>]/.test(trimmed)) {
      setUrlStatus({ type: 'error', message: t('search.invalidChars') });
      return;
    }
    if (!/[\p{L}\p{N}]/u.test(trimmed)) {
      setUrlStatus({ type: 'error', message: t('search.needLetterOrDigit') });
      return;
    }

    const result = canonicalizeAmazonInput(trimmed);
    if (!result.success && result.error) {
      setUrlStatus({ type: 'error', message: result.error });
      return;
    }
    trackExperimentConversion(ctaExperiment.experiment, ctaExperiment.variant, 'search_submitted', {
      queryLength: trimmed.length,
      isAmazonInput: trimmed.includes('amazon.') || /^[A-Z0-9]{10}$/i.test(trimmed),
    });
    setShowSuggestions(false);
    setRecent(pushRecent(trimmed));
    onSearch(trimmed, result.asin || undefined, result.wasCleaned);
  };

  const handleRecentPick = useCallback(
    (term: string) => {
      setQuery(term);
      setShowSuggestions(false);
      setIsFocused(false);
      setRecent(pushRecent(term));
      onSearch(term, undefined, false);
    },
    [onSearch],
  );

  const handleClearRecent = () => {
    clearRecent();
    setRecent([]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !query.trim()) return;
    if (activeIdx >= 0 && suggestions[activeIdx]) {
      pickSuggestion(suggestions[activeIdx]);
      return;
    }
    submitQuery(query);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && isSubmitting) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      setShowSuggestions(false);
      setActiveIdx(-1);
      return;
    }
    if (!showSuggestions || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, -1));
    }
  };

  const pickSuggestion = (p: Product) => {
    setQuery(p.canonicalTitle);
    setShowSuggestions(false);
    setRecent(pushRecent(p.canonicalTitle));
    navigate(`/compare?q=${encodeURIComponent(p.canonicalTitle)}`);
  };

  const isListboxOpen = showSuggestions && suggestions.length > 0;
  const activeOptionId =
    isListboxOpen && activeIdx >= 0 ? `${listboxId}-opt-${activeIdx}` : undefined;

  return (
    <div className={cn('relative', className)} ref={wrapperRef}>
      <form onSubmit={handleSubmit}>
        <div className="space-y-2">
          <div className="relative flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
              <Input
                type="text"
                value={query}
                onChange={(e) => handleInputChange(e.target.value)}
                onFocus={() => {
                  setShowSuggestions(true);
                  setIsFocused(true);
                }}
                onBlur={() => setIsFocused(false)}
                onKeyDown={handleKeyDown}
                placeholder={effectivePlaceholder}
                autoComplete="off"
                role="combobox"
                aria-label="Search products"
                aria-expanded={isListboxOpen}
                aria-controls={isListboxOpen ? listboxId : undefined}
                aria-autocomplete="list"
                aria-activedescendant={activeOptionId}
                className={cn(
                  'h-14 pl-12 pr-12 text-base rounded-xl border-2 bg-card shadow-card transition-all duration-200',
                  urlStatus.type === 'error' && 'border-destructive focus:border-destructive',
                  urlStatus.type === 'cleaned' && 'border-warning focus:border-warning',
                  urlStatus.type === 'valid' && 'border-success/50 focus:border-success',
                  urlStatus.type === 'none' && 'border-border focus:border-primary focus:shadow-card-hover'
                )}
              />
              {isFetching && (
                <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
              )}
            </div>
            <Button
              type="submit"
              variant="hero"
              size="lg"
              className="h-14 px-6 sm:px-8 whitespace-nowrap"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('search.buttonLoading')}
                </>
              ) : (
                buttonLabel
              )}
            </Button>
          </div>

          {isFocused && query.trim().length === 0 && recent.length > 0 && suggestions.length === 0 && (
            <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-card rounded-xl border border-border shadow-lg overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2 border-b border-border">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Recent searches
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleClearRecent();
                  }}
                  className="text-xs text-primary hover:underline"
                >
                  Clear all
                </button>
              </div>
              <ul>
                {recent.map((term) => (
                  <li key={term}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleRecentPick(term);
                      }}
                      onClick={() => handleRecentPick(term)}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left transition-colors min-h-[44px] hover:bg-secondary/40"
                    >
                      <Clock className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                      <span className="text-sm text-foreground truncate">{term}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isListboxOpen && (
            <ul
              id={listboxId}
              role="listbox"
              aria-label="Search suggestions"
              className="absolute z-50 top-full left-0 right-0 mt-1 bg-card rounded-xl border border-border shadow-lg overflow-hidden"
            >
              {suggestions.map((p, i) => {
                const best = findCheapestAvailable(p.prices ?? []);
                const optionId = `${listboxId}-opt-${i}`;
                return (
                  <li key={p.asin} role="option" id={optionId} aria-selected={activeIdx === i}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIdx(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickSuggestion(p);
                      }}
                      onClick={() => pickSuggestion(p)}
                      className={cn(
                        'w-full flex items-center gap-3 px-4 py-3 text-left transition-colors min-h-[44px]',
                        activeIdx === i ? 'bg-secondary/60' : 'hover:bg-secondary/40'
                      )}
                    >
                      <img
                        src={p.canonicalImage}
                        alt=""
                        loading="lazy"
                        className="w-10 h-10 rounded object-cover flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-foreground truncate">
                          {truncateTitle(p.canonicalTitle)}
                        </div>
                        <div className="text-xs text-muted-foreground">{formatCategoryLabel(p.category)}</div>
                      </div>
                      {best && best.basePrice !== null && (
                        <div className="text-sm font-semibold text-success flex-shrink-0">
                          From {best.currency}
                          {best.basePrice.toFixed(2)}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {urlStatus.type !== 'none' && (
            <div
              className={cn(
                'flex items-center gap-2 px-3 py-2 rounded-lg text-sm animate-fade-in',
                urlStatus.type === 'error' && 'bg-destructive/10 text-destructive',
                urlStatus.type === 'cleaned' && 'bg-warning/10 text-warning',
                urlStatus.type === 'valid' && 'bg-success/10 text-success'
              )}
            >
              {urlStatus.type === 'error' && <AlertCircle className="h-4 w-4 flex-shrink-0" />}
              {urlStatus.type === 'cleaned' && <Shield className="h-4 w-4 flex-shrink-0" />}
              {urlStatus.type === 'valid' && <CheckCircle2 className="h-4 w-4 flex-shrink-0" />}
              <span>{urlStatus.message}</span>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
