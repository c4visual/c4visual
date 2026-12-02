import { readPreference, writePreference } from "./storage";

/**
 * Whether the navigation is collapsed to the 64px icon rail: one setting of this browser
 * for every page, expanded unless the user collapsed it. Stored as `c4v.navigation`.
 */
const STORAGE_KEY = "navigation";
const COLLAPSED = "collapsed";
const EXPANDED = "expanded";

/** The stored setting; expanded when none is stored or storage is unavailable. */
export function loadNavigationCollapsed(): boolean {
  return readPreference(STORAGE_KEY) === COLLAPSED;
}

export function saveNavigationCollapsed(collapsed: boolean): void {
  writePreference(STORAGE_KEY, collapsed ? COLLAPSED : EXPANDED);
}
