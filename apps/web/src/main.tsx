// IBM Plex, bundled and served from the app's own origin (ADR-0019): IBM's split woff2 files in
// the weights and subsets the design uses, declared in diagram-ui's theme/fonts.css.
import "@c4visual/diagram-ui/theme/fonts.css";
import "./theme/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { createI18n } from "./i18n";
import { brandingQuery } from "./lib/api";
import { createQueryClient } from "./lib/query-client";
import { createAppRouter } from "./router";
import { applyTheme, loadThemePreference, resolveTheme, systemPrefersDark } from "./theme/theme";

// Apply the stored theme before the first render, so a dark page does not flash light.
applyTheme(resolveTheme(loadThemePreference(), systemPrefersDark()));

const i18n = createI18n();
const queryClient = createQueryClient();
const router = createAppRouter({ queryClient });
// The company branding, once, beside the router's first load: the app does not wait for it.
void queryClient.prefetchQuery(brandingQuery);

const container = document.getElementById("root");
if (container === null) throw new Error("index.html has no #root element");

createRoot(container).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} i18n={i18n} />
  </StrictMode>,
);
