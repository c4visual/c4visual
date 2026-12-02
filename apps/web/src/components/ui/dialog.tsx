// shadcn/ui dialog (Radix), adapted to the design tokens: `surface` panel, radius 12, `overlay`.
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ComponentProps, useRef } from "react";
import { usePortalContainer } from "../../lib/fullscreen";
import { cn } from "../../lib/utils";

export function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

export function DialogTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export function DialogClose(props: ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

export function DialogOverlay({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn("fixed inset-0 z-50 bg-overlay", className)}
      {...props}
    />
  );
}

/**
 * The opener of the dialog that opened last, until that dialog has closed. A dialog that opens
 * while another one closes (a palette entry that opens the upload dialog) finds the focus on
 * `<body>`, since the closing dialog's content is gone, and takes over that dialog's opener.
 */
let handover: Element | null = null;

/**
 * The panel of a dialog. Once it has closed, the focus goes back to the control that had it when
 * the dialog opened: the app's dialogs are controlled and have no `DialogTrigger`, and
 * Radix returns the focus only to a trigger, so it was left on `<body>`. A caller's
 * `onCloseAutoFocus` runs first, and one that calls `preventDefault()` keeps the focus its own;
 * the control gets the focus only while nothing else took it (what the choice opened, a page
 * that left) and while it is still in the document. A dialog opened from a closing dialog returns
 * the focus to that dialog's opener (`handover`).
 *
 * The panel never grows past the window: Radix locks the page's scrolling and the panel is
 * fixed, so a taller panel scrolls itself (its button row stays reachable). A caller with its
 * own flex layout and inner scrolling sets its own height classes, which `cn` merges over these.
 */
export function DialogContent({
  className,
  children,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  // Into the full-screen element while presenting, else the body.
  const container = usePortalContainer();
  /** What had the focus when the dialog opened. */
  const opener = useRef<Element | null>(null);
  return (
    <DialogPrimitive.Portal data-slot="dialog-portal" container={container}>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-[84px] left-1/2 z-50 max-h-[calc(100dvh-108px)] w-[640px] max-w-[calc(100%-32px)] -translate-x-1/2 overflow-x-hidden overflow-y-auto rounded-xl border border-border-control bg-surface text-text shadow-[0_24px_64px_var(--c4v-shadow)] outline-none",
          className,
        )}
        onOpenAutoFocus={(event) => {
          // Before the caller's handler, which may move the focus into the dialog.
          const active = document.activeElement;
          opener.current = active === null || active === document.body ? handover : active;
          handover = opener.current;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          const from = opener.current;
          opener.current = null;
          if (handover === from) handover = null;
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          const active = document.activeElement;
          if (
            from instanceof HTMLElement &&
            from.isConnected &&
            (active === null || active === document.body)
          ) {
            from.focus();
          }
        }}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-semibold text-base", className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-text-3", className)}
      {...props}
    />
  );
}
