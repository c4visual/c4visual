/**
 * A page's selection in its address: the journey's `?step=` and the process editor's `?task=`. The
 * page's own selections go there with replace, so the browser's Back returns to the selection, and
 * an address that changed from outside (a link to the same page while it is open) reaches the page
 * once. The page keeps the selection in its own state: a router navigation lands a render later.
 *
 * One link is missed: the page goes from the value shown to another and back before the router
 * shows the other, so `param` never changes. The other value may still come as a late echo, which
 * looks like a link to it, so the next change to it is taken for the page's own.
 */
import { useCallback, useEffect, useRef } from "react";

export interface SelectionParamOptions {
  /** The address's value, `undefined` without one. */
  readonly param: string | undefined;
  /** Writes a value to the address, with replace. */
  readonly onChange: (value: string | undefined) => void;
  /** The address changed, but not by the page. */
  readonly onOutside: (value: string | undefined) => void;
  /** Nothing is written while it is true; the last value goes to the address once it is not. */
  readonly hold?: boolean;
}

/** The writer of the page's own selections; its identity follows `onChange`. */
export function useSelectionParam(
  options: SelectionParamOptions,
): (value: string | undefined) => void {
  const { param, onChange, hold = false } = options;
  // The value the address has or is about to have, and the ones written that it has not shown yet,
  // in order: they are not taken for a new link.
  const address = useRef(param);
  const written = useRef<(string | undefined)[]>([]);
  // The last value while `hold`.
  const held = useRef<{ readonly value: string | undefined }>(undefined);
  const holding = useRef(hold);
  holding.current = hold;
  const outside = useRef(options.onOutside);
  outside.current = options.onOutside;
  const write = useCallback(
    (value: string | undefined) => {
      if (holding.current) {
        held.current = { value };
        return;
      }
      held.current = undefined;
      if (value === address.current) return;
      address.current = value;
      written.current.push(value);
      onChange(value);
    },
    [onChange],
  );
  useEffect(() => {
    if (param === address.current) {
      // The last one written: the router may have skipped the ones before it.
      written.current = [];
      return;
    }
    const own = written.current.indexOf(param);
    if (own !== -1) {
      written.current.splice(0, own + 1);
      return;
    }
    written.current = [];
    held.current = undefined;
    address.current = param;
    outside.current(param);
  }, [param]);
  useEffect(() => {
    if (!hold && held.current !== undefined) write(held.current.value);
  }, [hold, write]);
  return write;
}
