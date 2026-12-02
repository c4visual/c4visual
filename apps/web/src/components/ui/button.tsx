// shadcn/ui button, adapted to the design tokens: at most one primary per area, everything else
// secondary (docs/design/README.md, "Buttons").
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border text-[13px] transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // Dark `accent-hover` is a text colour, too light under white text: brighten the fill.
        primary:
          "border-accent-fill bg-accent-fill px-3.5 font-semibold text-on-accent hover:bg-accent-hover dark:hover:bg-accent-fill dark:hover:brightness-110",
        secondary: "border-border-control bg-surface px-3 text-text hover:bg-surface-subtle",
      },
      size: {
        default: "min-h-10",
        icon: "size-10 px-0 text-text-2",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { readonly asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      data-slot="button"
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}
