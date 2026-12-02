import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";

/** A neutral inner note (`surface-subtle`), as in the upload dialog: these are not findings. */
export function DialogNote(props: {
  readonly role?: "alert" | "status";
  readonly children: ReactNode;
}) {
  return (
    <p
      role={props.role}
      className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      {props.children}
    </p>
  );
}

/** How long "Kopiert" shows after a copy. */
export const COPIED_MS = 2000;

/**
 * "Kopieren" for a value that must be copied exactly: "Kopiert" for two seconds, announced
 * politely. Without clipboard access (an insecure origin, a denied permission) it asks to copy by
 * hand; the value stays selectable in its code block.
 */
export function CopyButton(props: { readonly text: string; readonly name: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(props.text);
      setState("copied");
      timer.current = setTimeout(() => setState("idle"), COPIED_MS);
    } catch {
      setState("failed");
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        className="min-h-9"
        aria-label={t("account.created.copyNamed", { name: props.name })}
        onClick={() => void copy()}
      >
        {state === "copied" ? t("account.created.copied") : t("account.created.copy")}
      </Button>
      <span role="status" className={state === "failed" ? "text-text-3 text-xs" : "sr-only"}>
        {state === "copied"
          ? t("account.created.copiedNamed", { name: props.name })
          : state === "failed"
            ? t("account.created.copyFailed")
            : ""}
      </span>
    </span>
  );
}

/** A read-only value in Plex Mono 12px on `surface-subtle` (the token, a setup line). */
export function CodeBlock(props: { readonly children: ReactNode }) {
  return (
    <pre className="m-0 min-w-0 flex-1 whitespace-pre-wrap break-all rounded-lg border border-border bg-surface-subtle px-3 py-2.5 font-mono text-text text-xs leading-5">
      {props.children}
    </pre>
  );
}
