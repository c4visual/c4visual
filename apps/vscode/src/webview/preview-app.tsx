/**
 * The preview's page: the Editor design's "Vorschau" (docs/product/views.md, the DSL editor;
 * the web editor's `live-preview.tsx`) with one change: the canvas fills the column. Header
 * h2 "Vorschau", the Plex Mono key of the view's focus, the pin toggle ("Anheften"; pressed
 * `accent-tint`/`accent`, 600, "Angeheftet", `aria-pressed`; the region is then "Vorschau,
 * angeheftet"); the 12px meta line "Systemkontext CRM · folgt dem Cursor", pinned "· angeheftet,
 * der Cursor steht in <file>"; the canvas (no minimap, no zoom controls); under it a short list
 * (`dl`, 104px labels): "Auswahl" with the selection's DSL path, then its first six details
 * (`PreviewGraph.facts`, element values as names, no links). Before the first declaration:
 * "Setzen Sie den Cursor in eine Deklaration …". A landscape's groups that can collapse show the
 * canvas's chevron: pressed, the page tells the extension, which keeps the collapsed
 * groups of each declaration and answers the view drawn with them. Props in, events out: the
 * extension holds what is followed, pinned or collapsed (`PreviewSession`).
 */
import { ViewCanvas } from "@c4visual/diagram-ui/canvas";
import { parseElementKey } from "@c4visual/model";
import { drawnItem, itemElement } from "@c4visual/views";
import { Fragment, type ReactNode, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import type { PreviewState } from "../preview-messages";
import type { PreviewFact, PreviewFactValue } from "../protocol";

/** `t` with a plain signature, for keys computed from data (fact names, enum values). */
type Translate = (key: string, options?: Readonly<Record<string, unknown>>) => string;

export interface PreviewAppProps {
  readonly state: PreviewState;
  /** "Anheften" pressed. */
  readonly onTogglePin: () => void;
  /** The chevron of group `group` pressed on the view of declaration `key`. */
  readonly onToggleGroup: (key: string, group: string) => void;
}

/** The design's pin icon (lucide `pin`, as on the Editor design). */
function PinIcon(): ReactNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-4"
    >
      <path d="M12 17v5" />
      <path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

/** The secondary button of the web app (`components/ui/button.tsx`), pressed in the accent tint. */
function buttonClass(pressed: boolean): string {
  return [
    "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border-control px-3 text-[13px] transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    pressed
      ? "bg-accent-tint font-semibold text-accent"
      : "bg-surface text-text hover:bg-surface-subtle",
  ].join(" ");
}

export function PreviewApp({ state, onTogglePin, onToggleGroup }: PreviewAppProps): ReactNode {
  const { t } = useTranslation();
  const { view, pinned } = state;
  const target = view?.target;
  const graph = view?.graph;
  // A click on the canvas selects another item until the preview moves to another declaration.
  const [picked, setPicked] = useState<{ readonly key: string; readonly id: string | null }>();
  const viewName =
    target === undefined
      ? undefined
      : t(`editor.preview.view.${target.view}`, { name: view?.focusName ?? "" });
  const selection =
    graph === undefined || target === undefined
      ? null
      : picked !== undefined && picked.key === target.key
        ? // A picked item inside a group collapsed since is no longer drawn.
          picked.id === null
          ? null
          : drawnItem(graph, picked.id)
        : drawnItem(graph, target.selection);
  const selectedKey =
    target === undefined
      ? undefined
      : graph !== undefined && selection !== null
        ? // A line drawn for several interfaces stands for the declaration when it is one of them.
          (itemElement(graph, selection, target.key) ?? target.key)
        : target.key;

  return (
    <section
      aria-label={t(pinned ? "editor.preview.labelPinned" : "editor.preview.label")}
      className="box-border flex h-full min-h-0 min-w-0 flex-col rounded-xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
        <h2 className="font-semibold text-base">{t("editor.preview.title")}</h2>
        {target !== undefined && (
          <span className="font-mono text-text-muted text-xs">{target.focus ?? target.key}</span>
        )}
        <span className="flex-[1_1_0]" />
        <button
          type="button"
          aria-pressed={pinned}
          disabled={target === undefined && !pinned}
          onClick={onTogglePin}
          className={buttonClass(pinned)}
        >
          <PinIcon />
          {t(pinned ? "editor.preview.pinned" : "editor.preview.pin")}
        </button>
      </div>
      {target === undefined || graph === undefined || viewName === undefined ? (
        <p className="px-[18px] py-6 text-sm text-text-3">{t("editor.preview.empty")}</p>
      ) : (
        <>
          <p className="px-4 pt-2.5 text-text-muted text-xs leading-[18px]">
            {viewName} ·{" "}
            {!pinned ? (
              t("editor.preview.following")
            ) : state.cursorFile === undefined ? (
              t("editor.preview.pinnedHere")
            ) : (
              <Trans
                i18nKey="editor.preview.pinnedCursor"
                values={{ file: state.cursorFile }}
                components={{ file: <span className="font-mono" /> }}
              />
            )}
          </p>
          <div className="min-h-0 flex-1 p-2">
            <ViewCanvas
              graph={graph}
              selection={selection}
              onSelect={(id) => setPicked({ key: target.key, id })}
              onToggleGroup={(group) => onToggleGroup(target.key, group)}
              minimap={false}
              controls={false}
              // The canvas fills the panel, which does not scroll: the wheel zooms.
              wheel="zoom"
              aria-label={t("editor.preview.canvas", { view: viewName })}
              className="h-full w-full"
            />
          </div>
          {selectedKey !== undefined && (
            <PreviewFacts facts={view?.facts[selectedKey]} selected={selectedKey} />
          )}
        </>
      )}
    </section>
  );
}

/** "Auswahl" with the selected element's DSL path, then its first details (as the web editor's). */
function PreviewFacts(props: {
  readonly facts: readonly PreviewFact[] | undefined;
  readonly selected: string;
}): ReactNode {
  const { t: typed } = useTranslation();
  const plain = typed as unknown as (key: string, options?: object) => unknown;
  const t: Translate = (key, options) => String(plain(key, { ...options }));
  const path = parseElementKey(props.selected)?.path;
  return (
    <dl className="m-0 grid shrink-0 grid-cols-[104px_minmax(0,1fr)] gap-x-2.5 gap-y-[7px] px-4 pt-1 pb-4 text-[13px]">
      <dt className="text-text-muted">{t("editor.preview.selection")}</dt>
      <dd className="m-0 min-w-0 break-words font-mono text-xs">{path ?? props.selected}</dd>
      {(props.facts ?? []).map((fact) => (
        <Fragment key={fact.property ?? fact.name}>
          <dt
            className={["text-text-muted", fact.name === "property" ? "font-mono text-xs" : ""]
              .join(" ")
              .trim()}
          >
            {fact.name === "property"
              ? (fact.property ?? "")
              : t(`explore.element.fact.${fact.name}`)}
          </dt>
          <dd
            className={[
              "m-0 min-w-0 break-words",
              fact.values.every((value) => value.kind === "text" && value.mono === true)
                ? "font-mono text-xs"
                : "",
            ]
              .join(" ")
              .trim()}
          >
            {fact.values.map((value) => factText(value, t)).join(", ")}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function factText(value: PreviewFactValue, t: Translate): string {
  if (value.kind === "text") return value.text;
  return t(`${value.set}.${value.value}`, { ns: "enums", defaultValue: String(value.value) });
}
