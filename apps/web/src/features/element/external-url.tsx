/** A maintained model URL: only absolute HTTP(S) can become an active external link. */
export function externalHttpHref(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Invalid or unsupported model values remain visible as literal text, never as navigation. */
export function ExternalUrl({ value }: { readonly value: string }) {
  const href = externalHttpHref(value);
  return href === undefined ? (
    value
  ) : (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="break-all text-accent underline underline-offset-2"
    >
      {value}
    </a>
  );
}
