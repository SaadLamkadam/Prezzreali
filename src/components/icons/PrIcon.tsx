import {
  Search,
  ReceiptText,
  Truck,
  ShieldCheck,
  BadgeAlert,
  Clock3,
  ExternalLink,
  Heart,
  RefreshCw,
  Scale,
  PackageCheck,
  CircleHelp,
  ChevronDown,
} from 'lucide-react';

const icons = {
  search: Search,
  receipt: ReceiptText,
  truck: Truck,
  verified: ShieldCheck,
  warning: BadgeAlert,
  clock: Clock3,
  external: ExternalLink,
  heart: Heart,
  refresh: RefreshCw,
  compare: Scale,
  packageCheck: PackageCheck,
  help: CircleHelp,
  chevronDown: ChevronDown,
};

type PrIconName = keyof typeof icons;

interface PrIconProps {
  name: PrIconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  'aria-hidden'?: boolean;
}

export function PrIcon({
  name,
  size = 18,
  strokeWidth = 1.9,
  className,
  'aria-hidden': ariaHidden = true,
}: PrIconProps) {
  const Icon = icons[name];
  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={ariaHidden}
    />
  );
}
