/**
 * The editor's live preview (Editor designs, "Vorschau"; editor-live-preview): the view of the
 * declaration at the cursor, derived in the view worker from the working copy's newest compile.
 * Each compile is a commit of its own for the view cache (`workingCopyCommit`, never a git id),
 * and the previous graph stays on screen while the next one is derived (`useViewGraph`). "Anheften"
 * keeps the shown declaration while the cursor moves on; the view still follows every compile
 * that has it. While the newest model lacks the declaration, the preview stays with the compile
 * it was last shown from (`nextPreview`), never with one of another ref.
 */
import { READABLE_ZOOM, ViewCanvas } from "@c4visual/diagram-ui";
import type { CompanyModel, ElementKey, ModelElement } from "@c4visual/model";
import { drawnItem, elementDetails, type Fact, type FactValue, itemElement } from "@c4visual/views";
import { PinIcon } from "lucide-react";
import { Fragment, useId, useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ExternalUrl } from "../element/external-url";
import type { Compiled } from "../views/compiled";
import {
  dslPath,
  enumLabel,
  nameOf,
  qualifiedName,
  type Translate,
  usePlainT,
} from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { useViewGraph } from "../views/use-view-graph";
import { StateMessage } from "../views/view-frame";
import type { CompiledParams } from "../working-copy/worker/protocol";
import { EDITOR_LAYOUT, type EditorLayoutClasses } from "./editor-layout";
import { nextPreview, type ShownPreview } from "./preview";

/**
 * The view cache's commit of a working-copy compile: per mounted preview and compile version,
 * so two working copies never share an entry, and never a git commit id (those are hex).
 */
export function workingCopyCommit(instance: string, version: number): string {
  return `working-copy:${instance}:${version}`;
}

/** The working copy's compile as the view pages' `Compiled` of a synthetic commit. */
export function workingCopyCompiled(
  instance: string,
  compiled: CompiledParams | undefined,
): Compiled | undefined {
  if (compiled === undefined) return undefined;
  const { model, diagnostics, stepSequences, bpmnCoverage } = compiled.result;
  return {
    commit: workingCopyCommit(instance, compiled.version),
    model,
    diagnostics,
    stepSequences,
    bpmnCoverage,
  };
}

/** Facts under the canvas, as on the design: a short list. */
const MAX_FACTS = 6;

/** Graphs of older compiles leave the cache soon: every keystroke derives one (ms). */
const PREVIEW_GC_MS = 10_000;

export interface LivePreviewProps {
  /** The working copy's newest compile (`useWorkingCopy(...).compiled`, as `c4v/compiled`). */
  readonly compiled: CompiledParams | undefined;
  /** The key of the declaration the cursor was last in. */
  readonly followed: ElementKey | undefined;
  /** The pinned key ("Anheften"); the page maps it through renames (F2). */
  readonly pinned: ElementKey | undefined;
  readonly onPin: (key: ElementKey | undefined) => void;
  /** The file the cursor is in, named while pinned. */
  readonly cursorPath: string | undefined;
  readonly currentRef: string;
  /** The page's layout: as usual, or full screen with the large preview (E-5). */
  readonly layout?: EditorLayoutClasses;
}

export function LivePreview(props: LivePreviewProps) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const instance = useId();
  const { pinned, layout = EDITOR_LAYOUT } = props;
  const key = pinned ?? props.followed;
  const newest = useMemo(
    () => workingCopyCompiled(instance, props.compiled),
    [instance, props.compiled],
  );
  // The last target and its compile stay while the newest model lacks the key (being typed), but
  // only on the ref they were shown for: after a ref switch the preview never shows the old one's.
  const last = useRef<{ readonly ref: string; readonly shown: ShownPreview<Compiled> }>(undefined);
  const shown = useMemo(
    () =>
      nextPreview(
        last.current?.ref === props.currentRef ? last.current.shown : undefined,
        newest,
        key,
        { audience, ref: props.currentRef },
      ),
    [newest, key, audience, props.currentRef],
  );
  last.current = shown === undefined ? undefined : { ref: props.currentRef, shown };
  const target = shown?.target;
  const model = shown?.source.model;
  const view = useViewGraph(shown?.source, target?.request, { gcTime: PREVIEW_GC_MS });
  const graph = view.data;
  // A click on the canvas selects another item until the preview moves to another declaration.
  const [picked, setPicked] = useState<{ readonly key: ElementKey; readonly id: string | null }>();
  const shownModel = model ?? { elements: {} };
  const viewName =
    target === undefined
      ? undefined
      : t(`editor.preview.view.${target.view}`, {
          name: target.focus === undefined ? "" : qualifiedName(shownModel, target.focus),
        });
  const isPinned = pinned !== undefined;
  const [legendOpen, setLegendOpen] = useState(false);
  const [largeOpen, setLargeOpen] = useState(false);

  const selection =
    graph === undefined || target === undefined
      ? null
      : picked !== undefined && picked.key === target.key
        ? picked.id
        : drawnItem(graph, target.selection);
  const selectedKey =
    target === undefined
      ? undefined
      : graph !== undefined && selection !== null
        ? // A line drawn for several interfaces stands for the declaration when it is one of them.
          (itemElement(graph, selection, target.key) ?? target.key)
        : target.key;
  // Only the details: the usage analyses of `elementFacts` run over the whole model.
  const details = useMemo(
    () =>
      model === undefined || selectedKey === undefined
        ? undefined
        : elementDetails(model, selectedKey),
    [model, selectedKey],
  );

  const togglePin = () => {
    if (isPinned) props.onPin(undefined);
    else if (target !== undefined) props.onPin(target.key);
  };

  return (
    <section
      aria-label={t(isPinned ? "editor.preview.labelPinned" : "editor.preview.label")}
      className={cn(
        "box-border flex min-h-0 min-w-0 flex-col rounded-xl border border-border bg-surface",
        layout.preview,
      )}
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
        <h2 className="font-semibold text-base">{t("editor.preview.title")}</h2>
        {target !== undefined && (
          <span className="font-mono text-text-muted text-xs">{target.focus ?? target.key}</span>
        )}
        <span className="flex-[1_1_0]" />
        {graph !== undefined && (
          <>
            <Button aria-expanded={legendOpen} onClick={() => setLegendOpen((open) => !open)}>
              {t(legendOpen ? "editor.preview.hideLegend" : "editor.preview.showLegend")}
            </Button>
            <Button onClick={() => setLargeOpen(true)}>{t("editor.preview.openLarge")}</Button>
          </>
        )}
        <Button
          aria-pressed={isPinned}
          disabled={target === undefined && !isPinned}
          onClick={togglePin}
          className={cn(isPinned && "bg-accent-tint font-semibold text-accent")}
        >
          <PinIcon aria-hidden="true" className="size-4" />
          {t(isPinned ? "editor.preview.pinned" : "editor.preview.pin")}
        </Button>
      </div>
      {target === undefined || viewName === undefined ? (
        <PanelMessage>{t("editor.preview.empty")}</PanelMessage>
      ) : (
        <>
          <p className="px-4 pt-2.5 text-text-muted text-xs leading-[18px]">
            {viewName} ·{" "}
            {!isPinned ? (
              t("editor.preview.following")
            ) : props.cursorPath === undefined ? (
              t("editor.preview.pinnedHere")
            ) : (
              <Trans
                i18nKey="editor.preview.pinnedCursor"
                values={{ file: props.cursorPath.split("/").at(-1) }}
                components={{ file: <span className="font-mono" /> }}
              />
            )}
          </p>
          {graph === undefined ? (
            <StateMessage loading={view.isPending} error={view.error} step="view" />
          ) : (
            <div className={cn("min-h-[320px] p-2", layout.previewCanvas)}>
              <ViewCanvas
                graph={graph}
                selection={selection}
                onSelect={(id) => setPicked({ key: target.key, id })}
                minimap={false}
                controls
                // A large context (the ERP's) starts readable with the selection in the middle,
                // panned, not shrunk to a thumbnail; „Alles einpassen“ still shows all.
                minFitZoom={READABLE_ZOOM}
                fitCentre
                legend={legendOpen}
                aria-label={t("editor.preview.canvas", { view: viewName })}
                className="h-full w-full"
              />
            </div>
          )}
          {model !== undefined && selectedKey !== undefined && (
            <PreviewFacts details={details} selected={selectedKey} model={model} t={pt} />
          )}
        </>
      )}
      <Dialog open={largeOpen && graph !== undefined} onOpenChange={setLargeOpen}>
        <DialogContent className="flex max-h-[calc(100dvh-108px)] w-[1100px] flex-col">
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle className="break-words">{viewName}</DialogTitle>
            <DialogDescription>{t("editor.preview.largeHint")}</DialogDescription>
          </div>
          {graph !== undefined && target !== undefined && (
            <div className="min-h-0 flex-1 overflow-y-auto" data-preview-scroll>
              <div className="h-[60dvh] min-h-[280px] p-2">
                <ViewCanvas
                  graph={graph}
                  selection={selection}
                  onSelect={(id) => setPicked({ key: target.key, id })}
                  minimap={false}
                  legend={legendOpen}
                  aria-label={t("editor.preview.largeCanvas", { view: viewName })}
                  className="h-full w-full"
                />
              </div>
            </div>
          )}
          <div className="flex justify-end border-border border-t px-[18px] py-3">
            <Button onClick={() => setLargeOpen(false)}>{t("editor.preview.closeLarge")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Selection and first details of the shown working copy; model links stay internal text, URLs are protected external links. */
function PreviewFacts(props: {
  readonly details: readonly Fact[] | undefined;
  readonly selected: ElementKey;
  readonly model: CompanyModel;
  readonly t: Translate;
}) {
  const { model, t } = props;
  const shown = props.details?.slice(0, MAX_FACTS) ?? [];
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  const url = Object.hasOwn(elements, props.selected) ? elements[props.selected]?.url : undefined;
  return (
    <dl className="m-0 grid grid-cols-[104px_minmax(0,1fr)] gap-x-2.5 gap-y-[7px] px-4 pt-1 pb-4 text-[13px]">
      <dt className="text-text-muted">{t("editor.preview.selection")}</dt>
      <dd className="m-0 min-w-0 break-words font-mono text-xs">{dslPath(props.selected)}</dd>
      {url !== undefined && (
        <>
          <dt className="text-text-muted">{t("explore.element.link")}</dt>
          <dd className="m-0 min-w-0 break-all">
            <ExternalUrl value={url} />
          </dd>
        </>
      )}
      {shown.map((fact) => (
        <Fragment key={fact.property ?? fact.name}>
          <dt className={cn("text-text-muted", fact.name === "property" && "font-mono text-xs")}>
            {fact.name === "property"
              ? (fact.property ?? "")
              : t(`explore.element.fact.${fact.name}`)}
          </dt>
          <dd
            className={cn(
              "m-0 min-w-0 break-words",
              fact.values.every((value) => value.kind === "text" && value.mono === true) &&
                "font-mono text-xs",
            )}
          >
            {fact.values
              .map((value) => factText(model, value, t, fact.name === "columns"))
              .join(", ")}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** A fact's value; a table's own columns (`short`) without „TABELLE.“. */
function factText(model: CompanyModel, value: FactValue, t: Translate, short: boolean): string {
  if (value.kind === "text") return value.text;
  if (value.kind === "enum") return enumLabel(t, value.set, value.value);
  return short ? nameOf(model, value.key) : qualifiedName(model, value.key);
}
