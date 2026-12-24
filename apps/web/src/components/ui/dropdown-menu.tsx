// shadcn/ui dropdown menu (Radix), adapted to the design tokens. Only the parts the shell uses.
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { CheckIcon } from "lucide-react";
import { type ComponentProps, createContext, useContext, useId } from "react";
import { usePortalContainer } from "../../lib/fullscreen";
import { cn } from "../../lib/utils";

/**
 * Set inside the list of a menu with a search field (`usePickerSearch`): the popup is a combobox
 * with a listbox then, so its items are options, not menu items. `enter` is the id of the option
 * that Enter in the search field picks, which is marked like the item with focus.
 */
export const DropdownMenuListbox = createContext<
  { readonly enter: string | undefined } | undefined
>(undefined);

/** The value of the radio group around an item: which option of a listbox is the chosen one. */
const RadioGroupValue = createContext<string | undefined>(undefined);

/** What makes an item an option of the listbox around it; nothing in an ordinary menu. */
function useOptionProps() {
  const id = useId();
  const listbox = useContext(DropdownMenuListbox);
  if (listbox === undefined) return undefined;
  return {
    id,
    role: "option",
    "data-picker-enter": listbox.enter === id ? "" : undefined,
  } as const;
}

export function DropdownMenu(props: ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

export function DropdownMenuTrigger(props: ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  // Into the full-screen element while presenting, else the body.
  const container = usePortalContainer();
  return (
    <DropdownMenuPrimitive.Portal container={container}>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[220px] overflow-y-auto rounded-xl border border-border-control bg-surface p-1 text-text shadow-[0_8px_24px_var(--c4v-shadow)]",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn("px-2.5 py-2 text-[13px] text-text-3", className)}
      {...props}
    />
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  const option = useOptionProps();
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        "relative flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-surface-subtle data-[picker-enter]:bg-surface-subtle data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      {...props}
      {...option}
    />
  );
}

export function DropdownMenuRadioGroup(
  props: ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>,
) {
  return (
    <RadioGroupValue value={props.value}>
      <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
    </RadioGroupValue>
  );
}

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  const option = useOptionProps();
  const chosen = useContext(RadioGroupValue) === props.value;
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "relative flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-lg py-1.5 pr-2.5 pl-8 text-[13px] outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-surface-subtle data-[picker-enter]:bg-surface-subtle data-[disabled]:opacity-50",
        className,
      )}
      {...props}
      {...option}
      {...(option === undefined ? {} : { "aria-selected": chosen, "aria-checked": undefined })}
    >
      <span className="pointer-events-none absolute left-2.5 flex size-4 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon aria-hidden="true" className="size-4 text-accent" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

/**
 * A radio item drawn as a list choice ("Vergleichen mit", the ref switcher's look): the chosen row
 * on `accent-tint` with the check at its end, not at its start.
 */
export function DropdownMenuChoiceItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-choice-item"
      className={cn(
        "relative flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-surface-subtle data-[state=checked]:bg-accent-tint data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      <DropdownMenuPrimitive.ItemIndicator className="inline-flex text-accent">
        <CheckIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </DropdownMenuPrimitive.ItemIndicator>
    </DropdownMenuPrimitive.RadioItem>
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  // A listbox holds options only: there the line is decoration.
  const listbox = useContext(DropdownMenuListbox) !== undefined;
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
      {...(listbox ? { role: "presentation", "aria-orientation": undefined } : {})}
    />
  );
}
