import { cn } from '@/lib/utils';

interface CustomFeatureCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  className?: string;
  style?: React.CSSProperties;
}

export function CustomFeatureCard({ icon, title, description, className, style }: CustomFeatureCardProps) {
  return (
    <div className={cn('group py-2', className)} style={style}>
      <div className="mb-4 text-foreground/80 group-hover:text-foreground transition-colors">
        {icon}
      </div>
      <h3
        className="text-base text-foreground mb-2"
        style={{ fontFamily: 'var(--font-display)', fontWeight: 500, letterSpacing: '-0.005em' }}
      >
        {title}
      </h3>
      <p className="text-sm text-muted-foreground leading-relaxed max-w-[28ch]">{description}</p>
    </div>
  );
}

// Custom SVG Icons - specific, intentional, human-feeling
export const MaltaVerifiedIcon = () => (
  <svg className="w-6 h-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {/* Box with check — bold, confident */}
    <path d="M6 4h12c1 0 2 1 2 2v10c0 1-1 2-2 2H6c-1 0-2-1-2-2V6c0-1 1-2 2-2z" />
    <path d="M9 11l2 2 4-4" />
  </svg>
);

export const FourMarketsIcon = () => (
  <svg className="w-6 h-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {/* Four stacked bars with varying heights — like a market */}
    <rect x="3" y="12" width="3" height="8" />
    <rect x="8" y="6" width="3" height="14" />
    <rect x="13" y="9" width="3" height="11" />
    <rect x="18" y="14" width="3" height="6" />
  </svg>
);

export const LowestPriceIcon = () => (
  <svg className="w-6 h-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {/* Dollar descending — bold downward motion */}
    <path d="M12 2v14" />
    <path d="M8 8l4 4 4-4" />
    <path d="M7 18h10" />
  </svg>
);

export const BuiltForMaltaIcon = () => (
  <svg className="w-6 h-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {/* Simple landmark/place marker — bold geometric */}
    <path d="M12 2l3 6h6l-5 4 2 6-6-4-6 4 2-6-5-4h6l3-6z" />
  </svg>
);
