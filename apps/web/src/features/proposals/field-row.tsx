import type { ProposalReview, ReviewAddedField, StepNames } from "@c4visual/api-contract";
import {
  type ChangedElement,
  type DataPath,
  type DiffEntry,
  type DiffValue,
  type FieldChange,
  fieldPathText,
  measureFilterText,
  type PropertyScaleChange,
  type WorkspaceSettingChange,
} from "@c4visual/model";
import { Fragment, type ReactElement, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import type { DiagnosticLabels } from "../diagnostics/render";
import { enumLabel, type Translate, usePlainT } from "../views/text";
import {
  baseId,
  type FieldLabelPart,
  fieldLabelParts,
  fieldNameKey,
  isSameNameRename,
  relationshipDetails,
  type ShownValue,
  scaleValuesText,
  shownValue,
} from "./proposal-review";
import { instructionWarningsText, settingDepartment } from "./setting-text";

// The one renderer of a `FieldChange`: the review page's field rows, the upload preview's
// and the edit panel's (`FieldRow`), and the save dialog's 13px lines (`FieldLine`). Both read a
// change the same way: field names translated (de, en), steps by name, element values by name,
// DSL values (keys, enum keywords, step ids) in Expert mode only. A value scale that differs
// (`PropertyScaleChange`) reads in the same two looks: `ScaleRow` and `ScaleLine`.
//
// A module of its own: the upload dialog (in every /r/$ref page's chunk) shows these lines too,
// and importing them from the review page would pull that whole lazy route into its chunk.

const MONO = "font-mono text-xs";

/** What a field change needs to read: the element it belongs to and the names to show. */
interface FieldChangeContext {
  readonly change: FieldChange;
  /** The element the change belongs to: its key finds the step names, its kind the enum sets. */
  readonly element: Pick<DiffEntry, "key" | "kind">;
  /** Element names (Management, KeyUser) or DSL paths (Expert); `step` names the steps too. */
  readonly names: DiagnosticLabels;
  /** Step names the proposal or upload carries (`StepNames`), before `names.step`. */
  readonly steps?: StepNames | undefined;
  /** An added element's details: hides technical file and node identity in plain modes. */
  readonly added?: boolean | undefined;
}

/**
 * Where a line is shown: `row` (the review's label column; Expert keys as written, as the Proposal
 * design draws them) or `inline` (the save dialog's 13px line; Expert DSL paths and step ids in
 * Plex Mono, as the Editor design draws them).
 */
type Layout = "row" | "inline";

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A label part's React key: its kind and what it names (a path names each part once). */
function partKey(part: FieldLabelPart): string {
  switch (part.kind) {
    case "step":
    case "lane":
      return `${part.kind}:${part.id}`;
    case "property":
      return `property:${part.key}`;
    case "field":
      return `field:${part.name}`;
  }
}

/**
 * The performer of the lane a change belongs to: a whole lane's `performer` (`["lanes", id]`) or
 * the lane's changed `performer` (`["lanes", id, "performer"]`), its value after the change if it
 * has one, else before.
 */
function laneRoleOf(change: FieldChange): string | undefined {
  if (change.type !== "value" || change.path[0] !== "lanes") return undefined;
  const role = (value: DiffValue | undefined): string | undefined => {
    if (change.path.length === 2) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
      value = (value as { readonly [key: string]: DiffValue }).performer;
    } else if (change.path.length !== 3 || change.path[2] !== "performer") {
      return undefined;
    }
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  return role(change.after) ?? role(change.before);
}

/** A process's `stages`: the path of its items change and of its order change. */
function isStagesPath(path: readonly string[]): boolean {
  return path.length === 1 && path[0] === "stages";
}

/** The value stream of a stage key (`stage:<stream>.<stage>`, spec 1.3). */
function valueStreamOf(stage: string): string | undefined {
  const match = /^stage:([^.]+)\./.exec(stage);
  return match === null ? undefined : `valueStream:${match[1]}`;
}

/** A field name, translated; a field without a label as written. */
function fieldName(t: Translate, name: string): string {
  const key = fieldNameKey(name);
  return key === undefined ? name : t(key);
}

/** The shared reading of one change: its label, its step names and its values. */
function useFieldChange(context: FieldChangeContext, layout: Layout) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { audience } = useAudience();
  const expert = audience === "expert";
  const { change, element, names } = context;
  const hideIdentity = context.added === true && !expert;

  /** A step of the element by name; without one, its id in Expert mode only. */
  const stepName = (id: string): string => {
    const steps = own(context.steps, element.key);
    const name = own(steps, id) ?? own(steps, baseId(id));
    if (typeof name === "string") return name;
    if (!names.technical) {
      const known = names.step(element.key, baseId(id));
      if (known !== baseId(id)) return known;
    }
    return expert ? id : t("proposals.review.changes.unnamedStep");
  };

  // Outside Expert mode a lane is named by its role: a lane holds only its id and its
  // performer, so the change carries it, as the whole lane or as the lane's `performer`.
  const laneRole = laneRoleOf(change);

  const partText = (part: FieldLabelPart): string => {
    switch (part.kind) {
      case "step":
        return t("proposals.review.field.step", { name: stepName(part.id) });
      case "lane":
        if (expert) return t("proposals.review.field.lane", { id: part.id });
        return laneRole === undefined
          ? t("proposals.review.field.lanes")
          : t("proposals.review.field.laneNamed", { name: names.element(laneRole) });
      case "property":
        // What the forms of a process set reads as there: „Status: Entwurf → Abgestimmt“ (#402), „Fachlich verantwortlich: … → …“ (#727).
        if (element.kind === "process" && part.key === "review_status")
          return plain("wellKnownProperty.review_status", { ns: "enums" });
        if (element.kind === "process" && part.key === "business_owner")
          return plain("wellKnownProperty.business_owner", { ns: "enums" });
        return t("proposals.review.field.property", { key: part.key });
      case "field":
        return fieldName(plain, part.name);
    }
  };

  // The Editor design's line names a step by its id in Plex Mono ("Schritt Task_Auftrag"), a lane
  // likewise; the review's row names it and shows the whole field path after the label.
  const partNode = (part: FieldLabelPart): ReactNode =>
    layout === "inline" && expert && (part.kind === "step" || part.kind === "lane") ? (
      <Trans
        i18nKey={part.kind === "step" ? "editor.save.field.stepId" : "editor.save.field.laneId"}
        values={{ id: part.id }}
        components={{ id: <span className={MONO} /> }}
      />
    ) : (
      partText(part)
    );

  const parts = fieldLabelParts(change.path);
  const label = parts.map((part, index) => (
    <Fragment key={partKey(part)}>
      {index > 0 && " · "}
      {partNode(part)}
    </Fragment>
  ));

  const shown = (item: DiffValue): ShownValue =>
    hideIdentity && change.path.length === 1 && change.path[0] === "bpmnFile"
      ? { kind: "text", text: t("proposals.review.changes.diagramAttached") }
      : shownValue(item, element.kind, change.path);

  const value = (item: DiffValue): ReactNode => (
    <Value value={shown(item)} names={names} expert={expert} layout={layout} />
  );
  // An order change (`OrderChange`) is of a process's stages or of its steps without BPMN.
  const stagesOrder = change.type === "order" && isStagesPath(change.path);

  return {
    expert,
    // The stages' order has a label of its own: the row beside it lists the stages gained and lost.
    labelText: stagesOrder
      ? t("proposals.review.field.stagesOrder")
      : parts.map(partText).join(" · "),
    label,
    /**
     * An item of an order change: a step by name, a stage with its value stream ("Auftrag bis
     * Zahlung · Versand": the first stage per stream is the process's place), in Expert mode by
     * its key like every reference.
     */
    orderItem: (id: string): ReactNode => {
      if (!stagesOrder) return stepName(id);
      const stream = expert ? undefined : valueStreamOf(id);
      return stream === undefined ? value(id) : `${names.element(stream)} · ${names.element(id)}`;
    },
    shown,
    value,
    sameNameRename: !expert && isSameNameRename(change, names.element),
  };
}

/**
 * A field of an added element's snapshot (`ReviewAddedField`) as the change `FieldRow` shows
 * under the element: a list as added items, any other value as its new value. The review page and
 * the upload preview read the snapshots the same way.
 */
export function addedFieldChange(field: ReviewAddedField, kind?: string): FieldChange {
  // A KPI's `time` and `unitPath` and a column's `maps` are one path (an array of field
  // keys), not a list of items.
  const isPath =
    field.path.length === 1 &&
    ((kind === "measure" && (field.path[0] === "time" || field.path[0] === "unitPath")) ||
      (kind === "column" && field.path[0] === "maps"));
  return Array.isArray(field.value) && !isPath
    ? { type: "items", path: field.path, added: field.value, removed: [] }
    : { type: "value", path: field.path, after: field.value };
}

/**
 * A field line: the 200px label (Expert: with the field path), then the change. Also the upload
 * preview's lines under "Geändert" (docs/design/README.md "Upload „Vorschlag senden“") and, with
 * `narrow` (a 112px label), ÄNDERUNGEN in the edit panel of Mein Bereich.
 */
export function FieldRow(props: {
  readonly change: FieldChange;
  readonly element: ChangedElement;
  readonly review: Pick<ProposalReview, "steps">;
  readonly names: DiagnosticLabels;
  /** The narrow panel's 112px label column instead of 200px. */
  readonly narrow?: boolean;
  /** Added-element details hide technical file/node identity in plain audience modes. */
  readonly added?: boolean;
}) {
  const { t } = useTranslation();
  const { change } = props;
  const field = useFieldChange(
    {
      change,
      element: props.element,
      names: props.names,
      steps: props.review.steps,
      added: props.added,
    },
    "row",
  );
  let body: ReactNode;
  if (change.type === "order") {
    body = (
      <span>
        <span className="text-text-3">{t("proposals.review.changes.order")}:</span>{" "}
        {change.after.map((id, index) => (
          // A stage may stand twice (C4V-VS-002); static per render.
          // biome-ignore lint/suspicious/noArrayIndexKey: the items are static per render
          <Fragment key={index}>
            {index > 0 && ", "}
            {field.orderItem(id)}
          </Fragment>
        ))}
      </span>
    );
  } else if (change.type === "items") {
    body = (
      <span className="flex flex-col">
        {change.added.map((item, index) => (
          // Lists keep duplicates (spec §14): the same item may stand twice; static per render.
          // biome-ignore lint/suspicious/noArrayIndexKey: the items are static per render
          <span key={`+${index}`}>
            <Sign text="+" label={t("proposals.review.changes.value.added")} /> {field.value(item)}
          </span>
        ))}
        {change.removed.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the items are static per render
          <span key={`-${index}`} className="text-text-3">
            <Sign text="−" label={t("proposals.review.changes.value.removed")} />{" "}
            {field.value(item)}
          </span>
        ))}
      </span>
    );
  } else if (field.sameNameRename) {
    // Only the key changed: "PLM → PLM" would read as no change at all.
    body = <span className="text-text-3">{t("proposals.review.changes.value.keyChanged")}</span>;
  } else if (change.before !== undefined && change.after !== undefined) {
    body = (
      <span>
        <span className="text-text-3">{field.value(change.before)}</span>{" "}
        <Sign text="→" label={t("proposals.review.changes.value.becomes")} />{" "}
        <b className="font-semibold">{field.value(change.after)}</b>
      </span>
    );
  } else if (change.after !== undefined) {
    body = (
      <span>
        <Sign text="+" label={t("proposals.review.changes.value.added")} />{" "}
        <b className="font-semibold">{field.value(change.after)}</b>
      </span>
    );
  } else {
    body = (
      <span className="text-text-3">
        <Sign text="−" label={t("proposals.review.changes.value.removed")} />{" "}
        {change.before === undefined ? null : field.value(change.before)}
      </span>
    );
  }
  return (
    <div
      className={cn(
        "grid gap-3 py-1.5 text-[13px] leading-[19px]",
        props.narrow === true
          ? "grid-cols-[112px_minmax(0,1fr)]"
          : "grid-cols-[200px_minmax(0,1fr)]",
      )}
      data-field={change.path.join(".")}
    >
      <span className="min-w-0 break-words text-text-3">
        {field.labelText}
        {field.expert && (
          <>
            {" "}
            <span className={cn(MONO, "text-text-muted")}>{change.path.join(".")}</span>
          </>
        )}
      </span>
      <span className="min-w-0 break-words">{body}</span>
    </div>
  );
}

/** The sentences of `FieldLine` (`editor.save.field.*`). */
type LineKey = `editor.save.field.${
  | "added"
  | "addedBare"
  | "addedRemoved"
  | "changed"
  | "changedBare"
  | "keyChanged"
  | "order"
  | "removed"
  | "removedBare"}`;

/**
 * One field change as a sentence: the save dialog's 13px line after an element chip (Editor
 * design: "Schritt Task_Auftrag · Über: crm_erp_angebot hinzugefügt"), the translated label, then
 * the value and what happened to it. Values read as in `FieldRow`. A whole record (a new step or
 * lane) is named by the label alone ("Schritt Auftrag prüfen hinzugefügt"), and list items without
 * anything to name them by are counted ("Attribute: 2 Einträge hinzugefügt").
 */
export function FieldLine(props: {
  readonly change: FieldChange;
  readonly element: Pick<DiffEntry, "key" | "kind">;
  readonly names: DiagnosticLabels;
  /** Step names the caller has beyond `names.step` (`StepNames`). */
  readonly steps?: StepNames;
}) {
  const { t } = useTranslation();
  const { change } = props;
  const field = useFieldChange(
    { change, element: props.element, names: props.names, steps: props.steps },
    "inline",
  );
  const line = (key: LineKey, components: Readonly<Record<string, ReactNode>> = {}) => (
    <span data-field={change.path.join(".")}>
      <Trans i18nKey={key} components={sentenceParts({ label: field.label, ...components })} />
    </span>
  );
  /** List items joined with ", "; counted when one of them has nothing to name it by. */
  const items = (values: readonly DiffValue[]): ReactNode =>
    values.some((item) => isNameless(field.shown(item)))
      ? t("editor.save.field.entries", { count: values.length })
      : values.map((item, index) => (
          // Lists keep duplicates (spec §14): the same item may stand twice; static per render.
          // biome-ignore lint/suspicious/noArrayIndexKey: the items are static per render
          <Fragment key={index}>
            {index > 0 && ", "}
            {field.value(item)}
          </Fragment>
        ));

  if (change.type === "order") return line("editor.save.field.order");
  if (change.type === "items") {
    if (change.added.length > 0 && change.removed.length > 0) {
      return line("editor.save.field.addedRemoved", {
        added: items(change.added),
        removed: items(change.removed),
      });
    }
    return change.added.length > 0
      ? line("editor.save.field.added", { value: items(change.added) })
      : line("editor.save.field.removed", { value: items(change.removed) });
  }
  if (field.sameNameRename) return line("editor.save.field.keyChanged");
  const { before, after } = change;
  if (before !== undefined && after !== undefined) {
    if (isRecord(field.shown(before)) || isRecord(field.shown(after))) {
      return line("editor.save.field.changedBare");
    }
    return line("editor.save.field.changed", {
      before: field.value(before),
      becomes: <Sign text="→" label={t("proposals.review.changes.value.becomes")} />,
      after: field.value(after),
    });
  }
  if (after !== undefined) {
    return isRecord(field.shown(after))
      ? line("editor.save.field.addedBare")
      : line("editor.save.field.added", { value: field.value(after) });
  }
  return before === undefined || isRecord(field.shown(before))
    ? line("editor.save.field.removedBare")
    : line("editor.save.field.removed", { value: field.value(before) });
}

/**
 * A value scale that differs (`PropertyScaleChange`) as a field line, in the look of
 * `FieldRow`: the label "Werte, niedrigster zuerst" (`named`: "Werteskala criticality", where no
 * heading names the scale), then the values, lowest first: `old → new` for a changed scale (a
 * reordered one too: the order is the ranking), `+ values` for an added and `− values` for a
 * removed one. A scale is no element: no key, no kind, the same text in every audience mode.
 */
export function ScaleRow(props: {
  readonly change: PropertyScaleChange;
  /** The label names the scale's property instead of its values. */
  readonly named?: boolean;
  /** The narrow panel's 112px label column instead of 200px. */
  readonly narrow?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const { change } = props;
  const before = change.before === undefined ? undefined : scaleValuesText(change.before);
  const after = change.after === undefined ? undefined : scaleValuesText(change.after);
  let body: ReactNode;
  if (before !== undefined && after !== undefined) {
    body = (
      <span>
        <span className="text-text-3">{before}</span>{" "}
        <Sign text="→" label={t("proposals.review.changes.value.becomes")} />{" "}
        <b className="font-semibold">{after}</b>
      </span>
    );
  } else if (after !== undefined) {
    body = (
      <span>
        <Sign text="+" label={t("proposals.review.changes.value.added")} />{" "}
        <b className="font-semibold">{after}</b>
      </span>
    );
  } else {
    body = (
      <span className="text-text-3">
        <Sign text="−" label={t("proposals.review.changes.value.removed")} /> {before}
      </span>
    );
  }
  return (
    <div
      className={cn(
        "grid gap-3 py-1.5 text-[13px] leading-[19px]",
        props.narrow === true
          ? "grid-cols-[112px_minmax(0,1fr)]"
          : "grid-cols-[200px_minmax(0,1fr)]",
      )}
      data-scale={change.property}
    >
      <span className="min-w-0 break-words text-text-3">
        {props.named === true
          ? t("proposals.review.field.propertyScale", { property: change.property })
          : t("proposals.review.field.scaleValues")}
      </span>
      <span className="min-w-0 break-words">{body}</span>
    </div>
  );
}

/**
 * A value scale that differs as a sentence, the save dialog's 13px line after the scale's chip, in
 * the words of `FieldLine`: "Werte, niedrigster zuerst: niedrig, hoch → niedrig, mittel, hoch",
 * "…: niedrig, mittel, hoch hinzugefügt" or "… entfernt".
 */
export function ScaleLine(props: { readonly change: PropertyScaleChange }) {
  const { t } = useTranslation();
  const { before, after } = props.change;
  const label = t("proposals.review.field.scaleValues");
  const line = (key: LineKey, components: Readonly<Record<string, ReactNode>>) => (
    <span data-scale={props.change.property}>
      <Trans i18nKey={key} components={sentenceParts({ label, ...components })} />
    </span>
  );
  if (before !== undefined && after !== undefined) {
    return line("editor.save.field.changed", {
      before: scaleValuesText(before),
      becomes: <Sign text="→" label={t("proposals.review.changes.value.becomes")} />,
      after: scaleValuesText(after),
    });
  }
  return after !== undefined
    ? line("editor.save.field.added", { value: scaleValuesText(after) })
    : line("editor.save.field.removed", { value: scaleValuesText(before ?? []) });
}

/**
 * The components of a `<Trans>` sentence: each self-closing tag (`<label/>`, `<value/>`) shows its
 * node as it is, so the words around it stay in one translated text.
 */
function sentenceParts(parts: Readonly<Record<string, ReactNode>>): Record<string, ReactElement> {
  return Object.fromEntries(
    Object.entries(parts).map(([name, node]) => [name, <span key={name}>{node}</span>]),
  );
}

/** A whole record (a new step or lane, an unknown shape): the label names it, not the value. */
function isRecord(value: ShownValue): boolean {
  return value.kind === "record";
}

/** A record without a name: nothing in a sentence would say which item it is. */
function isNameless(value: ShownValue): boolean {
  return value.kind === "record" && value.name === undefined;
}

/** A sign that colour does not carry alone: "+", "−", "→" with its words for screen readers. */
function Sign(props: { readonly text: string; readonly label: string }) {
  return (
    <>
      <span aria-hidden="true">{props.text}</span>
      <span className="sr-only">{props.label}</span>
    </>
  );
}

/**
 * One value: elements by name (Expert: by key on the review, by DSL path in the save dialog's
 * line), enum keywords by their label (Expert: both), a measure's field path by its fields' names
 * ("Rechnungsempfänger → Branche"; Expert: as the DSL writes it, `rechnung.kunde -> branche`) and
 * a filter with its operator's label and its values (Expert: its DSL text).
 */
function Value(props: {
  readonly value: ShownValue;
  readonly names: DiagnosticLabels;
  readonly expert: boolean;
  readonly layout: Layout;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { value, expert } = props;
  const element = (key: string) =>
    expert ? (
      <span className={MONO}>{props.layout === "row" ? key : props.names.element(key)}</span>
    ) : (
      props.names.element(key)
    );
  /** A step a document describes: its name, in Expert mode its id; ids show in Expert mode only. */
  const step = (process: string, id: string) => {
    if (expert) return <span className={MONO}>{id}</span>;
    const name = props.names.step(process, id);
    return name === id ? t("proposals.review.changes.unnamedStep") : name;
  };
  switch (value.kind) {
    case "text":
      return <>{value.text}</>;
    case "element":
      return (
        <>
          {element(value.key)}
          {value.purpose !== undefined && <> ({value.purpose})</>}
          {value.step !== undefined && <> · {step(value.key, value.step)}</>}
        </>
      );
    case "relationship": {
      const details = relationshipDetails(value, expert);
      return (
        <>
          {element(value.source)} → {element(value.target)}
          {details === undefined ? null : ` (${details})`}
        </>
      );
    }
    case "enum":
      return (
        <>
          {enumLabel(plain, value.set, value.value)}
          {expert && (
            <>
              {" "}
              <span className={cn(MONO, "font-normal text-text-muted")}>{String(value.value)}</span>
            </>
          )}
        </>
      );
    case "boolean":
      return (
        <>
          {value.value
            ? t("proposals.review.changes.value.yes")
            : t("proposals.review.changes.value.no")}
        </>
      );
    case "trigger":
      return (
        <>
          {enumLabel(plain, "trigger", value.trigger)}
          {value.schedule !== undefined && ` (${value.schedule})`}
        </>
      );
    case "path":
      return expert ? (
        <span className={MONO}>{fieldPathText(value.keys as DataPath)}</span>
      ) : (
        <>{value.keys.map((key) => props.names.element(key)).join(" → ")}</>
      );
    case "filter":
      if (expert) {
        return (
          <span className={MONO}>
            {measureFilterText({
              path: value.path as DataPath,
              operator: value.operator,
              values: value.values,
            })}
          </span>
        );
      }
      return (
        <>
          {value.path.map((key) => props.names.element(key)).join(" → ")}{" "}
          {enumLabel(plain, "filterOperator", value.operator)}{" "}
          {value.values
            .map((item) =>
              item === "true"
                ? t("proposals.review.changes.value.yes")
                : item === "false"
                  ? t("proposals.review.changes.value.no")
                  : item,
            )
            .join(", ")}
        </>
      );
    case "list":
      return (
        <>
          {value.items.map((item, index) => (
            // The items of one value in their written order; a repeated one is the same text.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <Fragment key={index}>
              {index > 0 && ", "}
              <Value value={item} names={props.names} expert={expert} layout={props.layout} />
            </Fragment>
          ))}
        </>
      );
    case "record":
      if (value.name !== undefined) return <>{value.name}</>;
      return expert ? (
        <span className={MONO}>{value.json}</span>
      ) : (
        t("proposals.review.changes.value.complex")
      );
  }
}

/** Old and new effective settings, in every audience's comparison. */
export function WorkspaceSettingsChanges(props: {
  readonly changes: readonly WorkspaceSettingChange[] | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (props.changes === undefined || props.changes.length === 0) return null;
  const month = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
  const row = (change: WorkspaceSettingChange) => {
    switch (change.setting) {
      case "currency":
        return { before: change.before, after: change.after };
      case "fiscalYearStart": {
        const name = (value: number) => month.format(new Date(Date.UTC(2020, value - 1, 1)));
        return { before: name(change.before), after: name(change.after) };
      }
      case "workInstructionWarnings":
        return {
          before: instructionWarningsText(change.before, t),
          after: instructionWarningsText(change.after, t),
        };
    }
  };
  const label = (change: WorkspaceSettingChange) => {
    const department =
      change.setting === "workInstructionWarnings" ? settingDepartment(change) : undefined;
    return department === undefined
      ? t(`proposals.review.changes.workspaceSettings.${change.setting}`)
      : t("proposals.review.changes.workspaceSettings.workInstructionWarningsOf", {
          name: department,
        });
  };
  return (
    <div className="rounded-lg bg-surface-subtle px-3 py-2 text-[13px]" data-workspace-settings="">
      <p className="mb-1 font-medium">{t("proposals.review.changes.workspaceSettings.title")}</p>
      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1">
        {props.changes.map((change) => {
          const { before, after } = row(change);
          // One line per setting, and per department for the work instructions.
          const of = "department" in change ? change.department : undefined;
          return (
            <Fragment key={`${change.setting} ${of ?? ""}`}>
              <dt>{label(change)}</dt>
              <dd className="text-text-2">
                {before} → {after}
              </dd>
            </Fragment>
          );
        })}
      </dl>
    </div>
  );
}
