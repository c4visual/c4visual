import { type RefObject, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { encode } from "uqr";

/** The address a printed code holds: the document's key and no version, and the scenario it was printed from. */
export function printedAddress(origin: string, key: string, scenario: string | undefined): string {
  const query = scenario === undefined ? "" : `?scenario=${encodeURIComponent(scenario)}`;
  return `${origin}/d/${key}${query}`;
}

/** A QR code as one shape, dark on light, with the quiet zone a reader needs. */
export function QrCode({ address }: { readonly address: string }) {
  const { t } = useTranslation();
  // Level M: still read with a fold or a stain on a part of it.
  const { size, data } = encode(address, { ecc: "M", border: 4 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return (
    <svg
      role="img"
      aria-label={t("documents.print.code")}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      data-address={address}
      className="size-[32mm] shrink-0 bg-surface text-text"
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}

/**
 * While it is on the page, prints are light: paper is white, and the dark theme hangs on a class, not on a media
 * query. Also for a print from the browser's own menu.
 */
export function useLightPrint(): void {
  useEffect(() => {
    const root = document.documentElement;
    let dark = false;
    const before = () => {
      dark = root.classList.contains("dark");
      root.classList.remove("dark");
    };
    const after = () => {
      if (dark) root.classList.add("dark");
      dark = false;
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      after();
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
}

/** Prints once every picture below `root` is there; one that fails is printed as the browser shows it. */
export async function printWithPictures(root: RefObject<HTMLElement | null>): Promise<void> {
  const pictures = [...(root.current?.querySelectorAll("img") ?? [])];
  await Promise.allSettled(pictures.map((picture) => picture.decode?.()));
  window.print();
}
