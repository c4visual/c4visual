/**
 * The journey's chosen step in the address (`?step=`, #489): the page's own choices go there with
 * replace, so the browser's Back returns to the step, and an address that changed from outside (a
 * link to the same process while its page is open) chooses the step it names. The page keeps the
 * choice in its own state: a router navigation lands a render later. As the process editor's
 * `?task=`.
 */
import { useCallback, useEffect, useRef } from "react";

export function useStepParam(options: {
  /** The address's step, `undefined` without one. */
  readonly param: string | undefined;
  readonly onStepChange: (step: string) => void;
  /** The address changed, but not by `write`. */
  readonly onOutside: (step: string | undefined) => void;
}): (step: string) => void {
  const { param, onStepChange } = options;
  // The step the address has or is about to have, and the ones written that it has not shown yet.
  const url = useRef(param);
  const written = useRef<string[]>([]);
  const outside = useRef(options.onOutside);
  outside.current = options.onOutside;
  useEffect(() => {
    if (param !== undefined && param !== url.current && written.current.includes(param)) return;
    written.current = [];
    if (param === url.current) return;
    url.current = param;
    outside.current(param);
  }, [param]);
  return useCallback(
    (step: string) => {
      if (step === url.current) return;
      url.current = step;
      written.current.push(step);
      onStepChange(step);
    },
    [onStepChange],
  );
}
