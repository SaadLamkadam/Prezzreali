interface HydrationProgressBarProps {
  hydratedCount: number;
  totalSlots: number;
  pendingCount: number;
  connected: boolean;
}

export function HydrationProgressBar({
  hydratedCount,
  totalSlots,
  pendingCount,
  connected,
}: HydrationProgressBarProps) {
  if (totalSlots === 0 || pendingCount === 0) return null;

  const completedSlots = Math.min(Math.max(hydratedCount, 0), totalSlots);
  const progress = totalSlots > 0 ? completedSlots / totalSlots : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Loading marketplace prices: ${completedSlots} of ${totalSlots} loaded`}
      className="flex items-center gap-3 text-xs text-muted-foreground mb-3"
    >
      <div className="flex-1 h-1 rounded-full bg-muted overflow-hidden">
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
      <span className="shrink-0 tabular-nums">
        {completedSlots}/{totalSlots} loaded
      </span>
      {!connected && pendingCount > 0 && (
        <span className="shrink-0 text-warning">polling</span>
      )}
    </div>
  );
}
