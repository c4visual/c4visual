/**
 * The reference date of the date-relative findings (spec §5: vendor support ended, the
 * last day to give notice near or past). A compile never reads a clock, so the web app passes
 * the viewer's current day into `portfolioDateFindings` explicitly: this context is the one place
 * that reads it. `<App today="…">` fixes it (tests); without one it is the browser's local date,
 * read when a component renders.
 */
import { createContext, type ReactNode, useContext } from "react";

const TodayContext = createContext<string | undefined>(undefined);

/** The local calendar date of `date` as `YYYY-MM-DD`. */
export function localIsoDate(date: Date): string {
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** Fixes the reference date for everything below (`date` as `YYYY-MM-DD`); absent: the clock. */
export function TodayProvider(props: {
  readonly date?: string | undefined;
  readonly children: ReactNode;
}) {
  return <TodayContext.Provider value={props.date}>{props.children}</TodayContext.Provider>;
}

/** The reference date as `YYYY-MM-DD`: the provider's, else the browser's current local date. */
export function useToday(): string {
  return useContext(TodayContext) ?? localIsoDate(new Date());
}
