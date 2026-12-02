import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import type { i18n } from "i18next";
import { I18nextProvider } from "react-i18next";
import { LastRefProvider } from "./components/shell/last-ref";
import { TodayProvider } from "./features/portfolio/today";
import { DocumentLanguage, WorkspaceLanguage } from "./i18n/use-locale";
import type { Drafts } from "./lib/drafts";
import { DraftsProvider } from "./lib/drafts-context";
import { AudienceProvider } from "./preferences/audience-provider";
import { ColourProfileChoiceProvider } from "./preferences/colour-profile";
import type { AppRouter } from "./router";
import { BrandingProvider } from "./theme/branding-provider";
import { ThemeProvider } from "./theme/theme-provider";

/**
 * The SPA: providers around the router. `main.tsx` and the tests build the parts. The last ref
 * opened lives above the router, so it outlasts the layouts of `/r/$ref` and `/account`. `drafts`
 * replaces this browser's editor drafts (tests); `today` (`YYYY-MM-DD`) fixes the reference date
 * of the date-relative findings instead of the browser's current day (tests).
 */
export function App(props: {
  readonly router: AppRouter;
  readonly queryClient: QueryClient;
  readonly i18n: i18n;
  readonly drafts?: Drafts;
  readonly today?: string;
}) {
  return (
    <I18nextProvider i18n={props.i18n}>
      <QueryClientProvider client={props.queryClient}>
        <ThemeProvider>
          <BrandingProvider>
            <AudienceProvider>
              <DocumentLanguage />
              <WorkspaceLanguage />
              <ColourProfileChoiceProvider>
                <DraftsProvider drafts={props.drafts}>
                  <LastRefProvider>
                    <TodayProvider date={props.today}>
                      <RouterProvider router={props.router} />
                    </TodayProvider>
                  </LastRefProvider>
                </DraftsProvider>
              </ColourProfileChoiceProvider>
            </AudienceProvider>
          </BrandingProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
