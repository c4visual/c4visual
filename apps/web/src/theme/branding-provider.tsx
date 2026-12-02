import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { brandingQuery } from "../lib/api";
import {
  accentOverrideCss,
  type Branding,
  brandingFrom,
  DEFAULT_BRANDING,
  documentTitle,
} from "./branding";
import { pageTitle, useCurrentPage } from "./page-title";

const BrandingContext = createContext<Branding>(DEFAULT_BRANDING);

/**
 * Provides the company branding the server answers (`brandingQuery`, read once at start):
 * `DEFAULT_BRANDING` until it answers and when it fails, so the app never waits for it.
 */
export function BrandingProvider({ children }: { readonly children: ReactNode }) {
  const { data } = useQuery(brandingQuery);
  const branding = useMemo(
    () => (data === undefined ? DEFAULT_BRANDING : brandingFrom(data)),
    [data],
  );
  return <BrandingValueProvider branding={branding}>{children}</BrandingValueProvider>;
}

/**
 * Provides `branding`, applies its accent override after the token defaults and sets the browser
 * tab's title: the page the mounted header names (`usePageTitle`) before "C4visual · <name>".
 * `BrandingProvider` passes the server's answer; component tests pass their own.
 */
export function BrandingValueProvider({
  branding,
  children,
}: {
  readonly branding: Branding;
  readonly children: ReactNode;
}) {
  const css = accentOverrideCss(branding.accent);
  const page = useCurrentPage();
  useEffect(() => {
    document.title = pageTitle(page, documentTitle(branding.name));
  }, [page, branding.name]);
  return (
    <BrandingContext value={branding}>
      {css !== "" && <style data-c4v-branding="">{css}</style>}
      {children}
    </BrandingContext>
  );
}

export function useBranding(): Branding {
  return useContext(BrandingContext);
}
