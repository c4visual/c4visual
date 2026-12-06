import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";

/** The target card can arrive after the router has already scrolled to the fragment. */
export function useFindingFocus(prefix: "local-" | "successor-", ready: boolean) {
  const anchor = useLocation({ select: (location) => location.hash });
  useEffect(() => {
    if (ready && anchor.startsWith(prefix)) document.getElementById(anchor)?.focus();
  }, [anchor, prefix, ready]);
}
