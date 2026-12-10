"use client";

import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cn } from "@/lib/utils";

// shadcn/ui switch
export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent",
      "bg-rule-strong transition-colors duration-150 data-[state=checked]:bg-accent",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
      "disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block size-4 rounded-full bg-paper-2 shadow-sm ring-0",
        "transition-transform duration-150 ease-out data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0.5",
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";

// shadcn/ui slider, with optional tick marks underneath
export const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn(
      "relative flex w-full touch-none select-none items-center py-2 data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-track">
      <SliderPrimitive.Range className="absolute h-full bg-accent" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb
      className={cn(
        "block size-4 cursor-grab rounded-full border-2 border-accent bg-paper-2 shadow-sm",
        "transition-[box-shadow] duration-150 hover:ring-4 hover:ring-accent/15 active:cursor-grabbing",
        "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus/35",
      )}
    />
  </SliderPrimitive.Root>
));
Slider.displayName = "Slider";

// Segmented control built on Radix RadioGroup (the 21st.dev "segmented" pattern):
// one sunken track, the chosen option raised on paper.
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  label,
  className,
  size = "md",
}: {
  value: T;
  onValueChange: (v: T) => void;
  options: Array<{ value: T; label: React.ReactNode; disabled?: boolean; hint?: string }>;
  label: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <RadioGroupPrimitive.Root
      aria-label={label}
      value={value}
      onValueChange={(v) => onValueChange(v as T)}
      orientation="horizontal"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-[8px] bg-paper-3 p-0.5",
        className,
      )}
    >
      {options.map((o) => (
        <RadioGroupPrimitive.Item
          key={o.value}
          value={o.value}
          disabled={o.disabled}
          title={o.hint}
          className={cn(
            "inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-well font-medium text-ink-2",
            "transition-[background-color,color,box-shadow] duration-150 hover:text-ink",
            "data-[state=checked]:bg-paper-2 data-[state=checked]:text-ink data-[state=checked]:shadow-[0_1px_2px_oklch(0%_0_0/0.08),0_0_0_1px_var(--color-rule)]",
            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
            "disabled:cursor-not-allowed disabled:opacity-45",
            size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-8 px-3 text-sm",
          )}
        >
          {o.label}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
