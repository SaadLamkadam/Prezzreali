import { Check, AlertTriangle, X, HelpCircle, Loader2 } from 'lucide-react';
import { AvailabilityStatus } from '@/types/product';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface AvailabilityIndicatorProps {
  status: AvailabilityStatus;
  rawText?: string;
  className?: string;
  needsHydration?: boolean;
}

const statusConfig: Record<string, { icon: typeof Check; labelKey: string; tooltipKey: string; className: string }> = {
  available: { icon: Check, labelKey: 'availability.listed', tooltipKey: 'availability.listedTip', className: 'text-success bg-success/10' },
  restricted: { icon: AlertTriangle, labelKey: 'availability.restricted', tooltipKey: 'availability.restrictedTip', className: 'text-warning bg-warning/10' },
  pending_hydration: { icon: Loader2, labelKey: 'availability.checking', tooltipKey: 'availability.checkingTip', className: 'text-primary bg-primary/10' },
  no_malta_shipping: { icon: HelpCircle, labelKey: 'availability.notSold', tooltipKey: 'availability.notSoldTip', className: 'text-muted-foreground/60 bg-muted/50' },
  hard_unavailable: { icon: X, labelKey: 'availability.unavailable', tooltipKey: 'availability.unavailableTip', className: 'text-destructive/70 bg-destructive/5' },
  not_sold_here: { icon: HelpCircle, labelKey: 'availability.notSold', tooltipKey: 'availability.notSoldTip', className: 'text-muted-foreground/85 bg-muted/50' },
} as const;

export function AvailabilityIndicator({ status, rawText, className, needsHydration = false }: AvailabilityIndicatorProps) {
  const { t } = useLocale();
  const isChecking = needsHydration;
  const displayConfig = isChecking
    ? { icon: Loader2, labelKey: 'availability.checking', tooltipKey: 'availability.checkingTip', className: 'text-primary bg-primary/10' }
    : statusConfig[status] ?? statusConfig.available;
  const Icon = displayConfig.icon;
  const label = t(displayConfig.labelKey);
  const tooltip = t(displayConfig.tooltipKey);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium", displayConfig.className, isChecking && 'animate-pulse', className)}>
          {isChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
          <span>{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs"><p className="text-sm">{rawText || tooltip}</p></TooltipContent>
    </Tooltip>
  );
}
