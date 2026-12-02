/** What the platform check reads of `navigator`: User-Agent Client Hints first, then the old field. */
export interface PlatformSource {
  readonly userAgentData?: { readonly platform?: string } | undefined;
  readonly platform?: string | undefined;
}

/**
 * True on Apple platforms (macOS, iPadOS, iOS), where the command key ⌘ takes the place of Ctrl:
 * `navigator.userAgentData.platform` ("macOS", Chromium) when the browser has it, otherwise
 * `navigator.platform` ("MacIntel", "iPad", "iPhone"). Unknown or missing means not Apple.
 */
export function isApplePlatform(source: PlatformSource | undefined): boolean {
  const platform = source?.userAgentData?.platform || source?.platform || "";
  return /^(mac|iphone|ipad|ipod)/i.test(platform);
}

/** The browser's platform (false outside a browser). */
export function browserIsApple(): boolean {
  return typeof navigator !== "undefined" && isApplePlatform(navigator as PlatformSource);
}
