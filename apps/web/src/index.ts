/**
 * React SPA for Management, KeyUsers and Experts. The app starts in `main.tsx`; these exports are
 * the setup other code (tests, tools) can share without starting it.
 */
export { createI18n, DEFAULT_LOCALE, detectLocale, resolveLocale } from "./i18n";
export {
  ACCENT_TOKENS,
  type AccentColors,
  type AccentOverride,
  type AccentToken,
  type AccentTokens,
  accentHoverOf,
  accentOverrideCss,
  type Branding,
  type BrandingLogo,
  brandAccentTokens,
  brandingFrom,
  DEFAULT_BRANDING,
  documentTitle,
  PRODUCT_NAME,
} from "./theme/branding";
export { THEME_PREFERENCES, type Theme, type ThemePreference } from "./theme/theme";
