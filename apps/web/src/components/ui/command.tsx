// shadcn/ui command (cmdk), adapted to the design tokens and the palette of the approved design:
// search row with an Esc button, label-style group headings, 44px items, `accent-tint` selection.
import { Command as CommandPrimitive } from "cmdk";
import { SearchIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export function Command({ className, ...props }: ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn("flex h-full w-full flex-col overflow-hidden bg-surface text-text", className)}
      {...props}
    />
  );
}

export function CommandDialog({
  title,
  description,
  closeLabel,
  closeHint,
  children,
  commandProps,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof Dialog> & {
  readonly title: string;
  readonly description: string;
  /** Accessible name of the close button; it starts with `closeHint` (WCAG 2.5.3, label in name). */
  readonly closeLabel: string;
  /** Visible text of the close button, the key that also closes the dialog. */
  readonly closeHint: string;
  readonly commandProps?: ComponentProps<typeof Command>;
  /** Once closed: `preventDefault()` keeps the focus from going back to where it was. */
  readonly onCloseAutoFocus?: (event: Event) => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog {...props}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Command label={title} {...commandProps}>
          {children}
        </Command>
        <DialogClose
          aria-label={closeLabel}
          className="absolute top-3.5 right-4 inline-flex min-h-8 cursor-pointer items-center rounded-lg border border-border-control bg-surface px-2.5 text-text-3 text-xs hover:bg-surface-subtle"
        >
          {closeHint}
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

export function CommandInput({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="flex items-center gap-2.5 border-border border-b py-3.5 pr-24 pl-4"
    >
      <SearchIcon aria-hidden="true" className="size-[18px] text-text-muted" strokeWidth={1.8} />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "min-h-8 flex-1 border-0 bg-transparent text-base text-text outline-none placeholder:text-text-muted",
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function CommandList({ className, ...props }: ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "max-h-[min(420px,60vh)] overflow-y-auto overflow-x-hidden p-2 text-sm",
        className,
      )}
      {...props}
    />
  );
}

export function CommandEmpty(props: ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className="px-2.5 py-6 text-center text-text-3"
      {...props}
    />
  );
}

export function CommandGroup({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        // The one label style: 12px, 600, tracked, uppercase, `text-muted`.
        "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-text-muted [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.04em]",
        className,
      )}
      {...props}
    />
  );
}

export function CommandItem({ className, ...props }: ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "flex min-h-11 cursor-pointer select-none items-center gap-3 rounded-lg px-2.5 text-text outline-none data-[disabled=true]:pointer-events-none data-[selected=true]:bg-accent-tint data-[disabled=true]:opacity-50 [&_svg]:shrink-0 [&_svg]:text-text-muted",
        className,
      )}
      {...props}
    />
  );
}

/** Secondary text of an item, after its name. */
export function CommandItemHint({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="command-item-hint"
      className={cn("truncate text-text-3", className)}
      {...props}
    />
  );
}
