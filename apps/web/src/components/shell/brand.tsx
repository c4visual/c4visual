import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { PRODUCT_NAME } from "../../theme/branding";
import { useBranding } from "../../theme/branding-provider";

/**
 * The C4visual mark: „C4“ in a frame with four connection points, transparent, in the token
 * `brand-mark` (a deeper cyan in light, the logo's own cyan in dark); the same drawing as
 * `apps/web/public/favicon.svg` and `docs/assets/c4visual-logo.svg`. Its strokes are those of
 * the favicon, which stay readable at the sidebar's 24 and 28 px.
 */
export function BrandMark({ size = 24 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="176 168 902 902"
      aria-hidden="true"
      className="shrink-0"
    >
      <g className="fill-brand-mark">
        <path
          fill="none"
          className="stroke-brand-mark"
          strokeWidth="48"
          d="M392 260H860A152 152 0 0 1 1002 412V828A152 152 0 0 1 860 975H392A152 152 0 0 1 250 828V412A152 152 0 0 1 392 260Z"
        />
        <circle cx="626" cy="260" r="64" />
        <circle cx="626" cy="975" r="64" />
        <circle cx="236" cy="618" r="62" />
        <circle cx="1016" cy="618" r="62" />
        <path d="M380 408H640L705 467L626 555L575 500H433L398 535V710L430 741H562L637 845H376L303 762V493Z" />
        <path
          fillRule="evenodd"
          d="M832 408H930V678H960V760H930V845H822V760H598L585 742V688ZM712 678H832V530Z"
        />
      </g>
    </svg>
  );
}

/**
 * The wordmark „C4visual“: bold IBM Plex Sans, „C4“ in the token `brand-mark`, „visual“ in the
 * text colour. The two coloured parts are CSS content of a hidden element, so the page holds one
 * text, "C4visual", for screen readers and copying. `className` sets its size.
 */
export function Wordmark({ className }: { readonly className?: string }) {
  return (
    <span data-wordmark="" className={cn("font-bold text-text tracking-[-0.015em]", className)}>
      <span
        aria-hidden="true"
        className="before:text-brand-mark before:content-['C4'] after:content-['visual']"
      />
      <span className="sr-only">{PRODUCT_NAME}</span>
    </span>
  );
}

/**
 * The top of the wide sidebar, the sign-in and the status pages: the wordmark alone, 22px; with a
 * company logo, the logo, 24px high, left of a 16px wordmark. `compact`: the 64px rail shows the
 * 28px mark (or the logo) only, "C4visual" for screen readers, and the company name as its tooltip,
 * as the rail's entries carry their names; no tooltip without a name.
 */
export function Brand({
  className,
  compact = false,
}: {
  readonly className?: string;
  readonly compact?: boolean;
}) {
  const { t } = useTranslation();
  const { name, logo } = useBranding();
  const alt = logo?.alt ?? t("shell.brand.logo");
  if (compact) {
    return (
      <div className={cn("flex justify-center pb-3", className)} title={name ?? undefined}>
        {logo === null ? (
          <BrandMark size={28} />
        ) : (
          <img src={logo.src} alt={alt} className="h-7 w-auto max-w-11" />
        )}
        <span className="sr-only">{PRODUCT_NAME}</span>
      </div>
    );
  }
  if (logo === null) {
    return (
      <div className={cn("flex items-center px-2.5 pt-0.5 pb-4", className)}>
        <Wordmark className="text-[22px] leading-7" />
      </div>
    );
  }
  return (
    <div className={cn("flex items-center gap-2.5 px-2.5 pt-1 pb-[18px]", className)}>
      <img
        src={logo.src}
        alt={alt}
        className="h-6 w-auto max-w-[112px] shrink-0 object-contain object-left"
      />
      <Wordmark className="text-base" />
    </div>
  );
}

/**
 * The company name at the foot of the wide sidebar; nothing without one. The rail has
 * no footer: there the name is the compact `Brand`'s tooltip.
 */
export function BrandFooter() {
  const { name } = useBranding();
  if (name === null) return null;
  return (
    <p className="mt-auto break-words px-2.5 pt-4 text-[13px] text-text-3 leading-[18px]">{name}</p>
  );
}
