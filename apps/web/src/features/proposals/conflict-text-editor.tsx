import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import type { ConflictCompareEditorProps } from "./conflict-compare-editor";

export interface ConflictTextEditorProps {
  readonly path: string;
  /** Sizes the box in every state (loading, Monaco, textarea); without it the box is 280px high. */
  readonly className?: string;
  /** The target's version, the read-only side of the comparison (`null`: no such file). */
  readonly original: string | null;
  readonly target: string;
  /** The edited text. */
  readonly value: string;
  readonly onChange: (text: string) => void;
}

type CompareSurface = ComponentType<ConflictCompareEditorProps>;

let loading: Promise<CompareSurface> | undefined;

/** The lazy Monaco surface, once per page; a chunk that fails to load is tried again next time. */
function loadCompareSurface(): Promise<CompareSurface> {
  loading ??= import("./conflict-compare-editor").then(
    (module) => module.ConflictCompareEditor,
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

const TEXTAREA =
  "block h-[280px] w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 font-mono text-text text-xs leading-5";

/**
 * The edit of one conflicted file ("Im Vergleich bearbeiten"): Monaco's diff editor when it loads
 * (the target's version beside the edited text), else a textarea with the edited text. Until
 * Monaco is there, the box says it is loading; a failed load (the chunk or Monaco itself)
 * switches to the textarea for this file.
 */
export function ConflictTextEditor(props: ConflictTextEditorProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const [surface, setSurface] = useState<CompareSurface | "textarea" | undefined>(undefined);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let current = true;
    loadCompareSurface().then(
      (component) => current && setSurface(() => component),
      () => current && setSurface("textarea"),
    );
    return () => {
      current = false;
    };
  }, []);

  const label = t("proposals.refresh.dialog.editLabel", { path: props.path });
  if (surface === "textarea") {
    return (
      <textarea
        aria-label={label}
        spellCheck={false}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        className={cn(TEXTAREA, props.className)}
        data-surface="textarea"
      />
    );
  }
  const Surface = surface;
  return (
    <div
      className={cn(
        "relative h-[280px] overflow-hidden rounded-lg border border-border-input",
        props.className,
      )}
      data-surface="monaco"
    >
      {Surface !== undefined && (
        <Surface
          path={props.path}
          original={props.original ?? ""}
          originalLabel={t("proposals.refresh.dialog.originalLabel", {
            path: props.path,
            target: props.target,
          })}
          value={props.value}
          ariaLabel={label}
          locale={locale}
          onChange={props.onChange}
          onReady={() => setReady(true)}
          onUnavailable={() => setSurface("textarea")}
        />
      )}
      {!ready && (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center bg-surface text-[13px] text-text-3"
        >
          {t("proposals.refresh.dialog.loadingEditor")}
        </p>
      )}
    </div>
  );
}
