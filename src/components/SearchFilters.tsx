import { useState, useEffect, useMemo, useId } from 'react';
import {
  ALL_CONDITIONS,
  CONDITION_LABEL_KEYS,
  SearchFilters,
  SortOption,
  SORT_LABELS,
  DEFAULT_FILTERS,
} from '@/types/filters';
import { Marketplace, MARKETPLACE_NAMES, ProductCondition } from '@/types/product';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface SearchFiltersProps {
  filters: SearchFilters;
  onChange: (filters: SearchFilters) => void;
  className?: string;
}

// Stable-key serializer so we can detect "draft differs from applied"
// without doing a deep recursive equality. Both objects have the same
// shape (SearchFilters), so this is sufficient.
function filtersFingerprint(f: SearchFilters): string {
  return JSON.stringify({
    sort: f.sort,
    inStockOnly: f.inStockOnly ?? true,
    freeShippingOnly: f.freeShippingOnly ?? false,
    noImportFeeRisk: f.noImportFeeRisk ?? false,
    maltaConfirmedOnly: f.maltaConfirmedOnly ?? false,
    marketplaces: [...(f.marketplaces ?? [])].sort(),
    conditions: f.conditions ? [...f.conditions].sort() : null,
    priceRange: f.priceRange ?? null,
  });
}

export function SearchFiltersBar({ filters, onChange, className }: SearchFiltersProps) {
  const { t } = useLocale();
  const idPrefix = useId();

  // Draft buffer — changes don't propagate until the user clicks Apply.
  // The applied filters live in the parent (URL-canonical); we mirror them
  // here whenever they change externally (e.g. URL navigation, reset from
  // another component).
  const [draft, setDraft] = useState<SearchFilters>(filters);

  useEffect(() => {
    setDraft(filters);
  }, [filters]);

  const dirty = useMemo(
    () => filtersFingerprint(draft) !== filtersFingerprint(filters),
    [draft, filters],
  );

  const handleSortChange = (sort: SortOption) => {
    setDraft({ ...draft, sort });
  };

  const handleInStockToggle = () => {
    setDraft({ ...draft, inStockOnly: !draft.inStockOnly });
  };

  const handleMarketplaceToggle = (marketplace: Marketplace) => {
    const current = draft.marketplaces || [];
    const updated = current.includes(marketplace)
      ? current.filter(m => m !== marketplace)
      : [...current, marketplace];
    setDraft({ ...draft, marketplaces: updated.length > 0 ? updated : undefined });
  };

  // Condition checkbox semantics:
  //  - undefined  → no filter; every condition surfaces (default)
  //  - non-empty  → allow-list; only checked conditions surface
  // An empty allow-list would hide everything, so we collapse it back to
  // undefined ("show all") rather than leave the user staring at zero results.
  const handleConditionToggle = (condition: ProductCondition) => {
    const current = draft.conditions ?? ALL_CONDITIONS;
    const updated = current.includes(condition)
      ? current.filter(c => c !== condition)
      : [...current, condition];
    const allChecked = ALL_CONDITIONS.every(c => updated.includes(c));
    setDraft({
      ...draft,
      conditions: updated.length === 0 || allChecked ? undefined : updated,
    });
  };

  const isConditionChecked = (condition: ProductCondition): boolean =>
    draft.conditions ? draft.conditions.includes(condition) : true;

  const applyDraft = () => {
    if (!dirty) return;
    onChange(draft);
  };

  // Reset = clear the draft AND the applied filters in one click. The
  // user shouldn't have to click Apply after Reset — the intent is
  // already final.
  const resetAll = () => {
    setDraft(DEFAULT_FILTERS);
    onChange(DEFAULT_FILTERS);
  };

  return (
    <div className={cn('bg-card border border-border/30 rounded-lg p-3 lg:p-4 space-y-3 lg:space-y-4', className)}>
      {/* Priced offers only — the toggle keys off "has a base price". In V1 we
          never confirm Malta delivery, so the old "Malta confirmed" label was
          untrue; this reflects what it actually does. */}
      <div className="space-y-2 pb-3 border-b border-border/20">
        <div className="flex items-center justify-between">
          <label htmlFor={`${idPrefix}-malta-confirmed`} className="text-sm font-semibold cursor-pointer">
            Priced offers only
          </label>
          <Checkbox
            id={`${idPrefix}-malta-confirmed`}
            checked={draft.maltaConfirmedOnly ?? false}
            onCheckedChange={() => setDraft({ ...draft, maltaConfirmedOnly: !draft.maltaConfirmedOnly })}
          />
        </div>
        <p className="text-xs text-muted-foreground">Hide catalog items that don't have a current price yet</p>
      </div>

      {/* Sort */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase text-muted-foreground">{t('filters.sort')}</label>
        <Select value={draft.sort} onValueChange={handleSortChange}>
          <SelectTrigger aria-label={t('filters.sort')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Marketplaces */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase text-muted-foreground">{t('filters.marketplaces')}</label>
        <div className="space-y-2">
          {Object.entries(MARKETPLACE_NAMES).map(([code, name]) => {
            const checkboxId = `${idPrefix}-marketplace-${code}`;
            return (
              <div key={code} className="flex items-center gap-2">
                <Checkbox
                  id={checkboxId}
                  checked={draft.marketplaces?.includes(code as Marketplace) ?? false}
                  onCheckedChange={() => handleMarketplaceToggle(code as Marketplace)}
                />
                <label htmlFor={checkboxId} className="cursor-pointer text-sm">
                  {name}
                </label>
              </div>
            );
          })}
        </div>
      </div>

      {/* Condition */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase text-muted-foreground">{t('filters.condition')}</label>
        <div className="space-y-2">
          {ALL_CONDITIONS.map((condition) => {
            const checkboxId = `${idPrefix}-condition-${condition}`;
            return (
              <div key={condition} className="flex items-center gap-2">
                <Checkbox
                  id={checkboxId}
                  checked={isConditionChecked(condition)}
                  onCheckedChange={() => handleConditionToggle(condition)}
                />
                <label htmlFor={checkboxId} className="cursor-pointer text-sm">
                  {t(CONDITION_LABEL_KEYS[condition])}
                </label>
              </div>
            );
          })}
        </div>
      </div>

      {/* Offer Quality */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase text-muted-foreground">{t('filters.quality')}</label>
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${idPrefix}-in-stock-only`}
              checked={draft.inStockOnly ?? true}
              onCheckedChange={handleInStockToggle}
            />
            <label htmlFor={`${idPrefix}-in-stock-only`} className="cursor-pointer text-sm">
              {t('filters.inStockOnly')}
            </label>
          </div>
        </div>
      </div>

      {/* Apply / Reset.
          Apply is the primary action — only enabled when the draft differs
          from what's currently applied. This stops noisy URL updates +
          re-renders + scroll resets every time the user toggles a single
          checkbox while still deciding what they want. */}
      <div className="space-y-2 pt-1">
        <Button
          variant="default"
          size="sm"
          onClick={applyDraft}
          disabled={!dirty}
          className="w-full"
          aria-label={t('filters.apply')}
        >
          {dirty ? t('filters.apply') : t('filters.applied')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={resetAll}
          className="w-full"
        >
          {t('filters.reset')}
        </Button>
      </div>
    </div>
  );
}
