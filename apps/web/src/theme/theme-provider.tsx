import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  applyTheme,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  shareThemeWithHelp,
  systemPrefersDark,
  type Theme,
  type ThemePreference,
  watchSystemTheme,
} from "./theme";

interface ThemeContextValue {
  readonly preference: ThemePreference;
  readonly theme: Theme;
  readonly setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Light/dark/system theme, persisted per browser and applied as `.dark` on <html>. */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const [preference, setPreferenceState] = useState(loadThemePreference);
  const prefersDark = useSyncExternalStore(watchSystemTheme, systemPrefersDark, () => false);
  const theme = resolveTheme(preference, prefersDark);

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => shareThemeWithHelp(preference), [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    saveThemePreference(next);
    setPreferenceState(next);
  }, []);

  const value = useMemo(
    () => ({ preference, theme, setPreference }),
    [preference, theme, setPreference],
  );
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error("useTheme needs a <ThemeProvider>");
  return value;
}
