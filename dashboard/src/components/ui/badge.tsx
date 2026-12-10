import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// shadcn/ui badge: a small squared tag in sentence case. Never a pill with a dot.
const badgeVariants = cva(
  "inline-flex items-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 py-0.5 text-xs font-medium leading-none [&_svg]:size-3",
  {
    variants: {
      variant: {
        neutral: "bg-paper-3 text-ink-2",
        ok: "bg-accent-soft text-accent dark:text-accent",
        warn: "bg-warning-soft text-warning",
        danger: "bg-error-soft text-error",
        outline: "border border-rule-strong text-ink-2",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
