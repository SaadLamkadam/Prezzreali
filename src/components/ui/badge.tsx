import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Calm status chips, not loud coupon badges.
 * Confirmed (trust green) and estimated (warning amber, dashed) MUST look different.
 * See INV-BRAND-001 and docs/DESIGN_TOKENS.md.
 */
const badgeVariants = cva(
  "inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1",
  {
    variants: {
      variant: {
        default:
          "border border-border bg-muted text-muted-foreground hover:bg-muted/80",
        secondary:
          "border border-border bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20",
        outline:
          "border border-border text-foreground hover:bg-secondary/40",

        // Trust-tier variants — these must visually differ from each other.
        confirmed:
          "border border-success/35 bg-success/12 text-success font-semibold hover:bg-success/15",
        estimated:
          "border border-dashed border-warning/50 bg-transparent text-warning hover:bg-warning/5",
        pending:
          "border border-border bg-muted text-muted-foreground",
        info:
          "border border-info/30 bg-info/10 text-info hover:bg-info/15",

        // Legacy aliases
        success:
          "border border-success/35 bg-success/12 text-success font-semibold hover:bg-success/15",
        warning:
          "border border-dashed border-warning/50 bg-transparent text-warning hover:bg-warning/5",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
