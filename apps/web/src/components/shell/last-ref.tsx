import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { DEFAULT_REF } from "../../lib/refs";

interface LastRef {
  current: string;
}

const LastRefContext = createContext<LastRef | undefined>(undefined);

/**
 * Remembers the last ref opened in this tab, for the pages without a ref (`/account/…`): their
 * navigation entries lead there and the ref switcher shows it (docs/design/README.md, "Pages
 * without a ref"). It lives in memory only, so a reload or a direct link starts at `main`.
 */
export function LastRefProvider(props: { readonly children: ReactNode }) {
  const [lastRef] = useState<LastRef>(() => ({ current: DEFAULT_REF }));
  return <LastRefContext.Provider value={lastRef}>{props.children}</LastRefContext.Provider>;
}

/** Records `ref` as the last ref opened (the `/r/$ref` layout). */
export function useRememberRef(ref: string): void {
  const lastRef = useContext(LastRefContext);
  useEffect(() => {
    if (lastRef !== undefined) lastRef.current = ref;
  }, [lastRef, ref]);
}

/** The last ref opened in this tab, `main` before any. Read once per render of a ref-free page. */
export function useLastRef(): string {
  return useContext(LastRefContext)?.current ?? DEFAULT_REF;
}
