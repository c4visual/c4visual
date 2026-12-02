import type { ReviewAddedElements } from "@c4visual/api-contract";
import type { ChangedElement, ModelDiff } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import type { DiagnosticLabels } from "../diagnostics/render";
import { Chip } from "../views/ui/panel";
import { addedFieldChange, FieldRow, ScaleRow, WorkspaceSettingsChanges } from "./field-row";
import { fieldChangeKey, scaleChanges, shownFields } from "./proposal-review";

// A module of its own, as field-row.tsx: the upload dialog (in every /r/$ref page's chunk) and the
// edit panel of Mein Bereich show these lines.

/** The keys of each change group, as the upload preview's `elements` lists them. */
export interface ElementChangeKeys {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

/** The keys of each change group of a model diff. */
export function changeKeys(diff: ModelDiff): ElementChangeKeys {
  return {
    added: diff.added.map((entry) => entry.key),
    removed: diff.removed.map((entry) => entry.key),
    changed: diff.changed.map((entry) => entry.key),
  };
}

const CHANGE_GROUPS = [
  ["added", "review.upload.preview.elementsAdded"],
  ["removed", "review.upload.preview.elementsRemoved"],
  ["changed", "review.upload.preview.elementsChanged"],
] as const;

/** The groups' labels, translated, where a surface names them otherwise than the upload preview. */
export type ChangeGroupLabels = Readonly<Record<keyof ElementChangeKeys, string>>;

/** Chips per change group; a first upload adds every element, the rest is counted. */
const MAX_CHANGE_CHIPS = 24;

/**
 * The changed elements as chips per group ("Neu · 1", "Geändert · 2"), then the field lines of
 * the changed ones (`FieldRow`, old value → new value): the upload preview's "Elemente", the
 * edit panel's ÄNDERUNGEN (`narrow`: the 112px label column) and the side list of the scenario
 * diff view (`narrow`, and `groupLabels` "New" in English). The value
 * scales the diff changes (`diff.propertyScales`) are one more group, "Werteskalen · 1"
 * with the properties as chips, and one block of lines (`ScaleRow`: "Werteskala criticality",
 * old values → new values); a diff with only a scale change is not "Keine Elemente geändert".
 */
export function ElementChangeList(props: {
  readonly changes: ElementChangeKeys;
  readonly diff: ModelDiff;
  readonly steps: Parameters<typeof FieldRow>[0]["review"]["steps"];
  readonly labels: DiagnosticLabels;
  readonly narrow?: boolean;
  /** The groups' labels instead of the upload preview's. */
  readonly groupLabels?: ChangeGroupLabels;
  /** The added elements' fields (the upload preview's `addedElements`), as on the review page. */
  readonly added?: ReviewAddedElements | undefined;
}) {
  const { t } = useTranslation();
  const groups = CHANGE_GROUPS.filter(([group]) => props.changes[group].length > 0);
  const scales = scaleChanges(props.diff);
  if (groups.length === 0 && scales.length === 0 && !props.diff.workspaceSettings?.length) {
    return <p className="text-[13px] text-text-3">{t("review.upload.preview.elementsNone")}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map(([group, label]) => (
        <div key={group} className="flex flex-wrap items-center gap-1.5" data-changes={group}>
          <span className="mr-1 font-medium text-[13px]">
            {props.groupLabels?.[group] ?? t(label)} · {props.changes[group].length}
          </span>
          {props.changes[group].slice(0, MAX_CHANGE_CHIPS).map((key) => (
            <Chip key={key} className={cn(props.labels.technical && "font-mono")}>
              {props.labels.element(key)}
            </Chip>
          ))}
          {props.changes[group].length > MAX_CHANGE_CHIPS && (
            <span className="text-[13px] text-text-3">
              {t("review.upload.preview.more", {
                number: props.changes[group].length - MAX_CHANGE_CHIPS,
              })}
            </span>
          )}
        </div>
      ))}
      {scales.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-changes="propertyScales">
          <span className="mr-1 font-medium text-[13px]">
            {t("review.upload.preview.propertyScales")} · {scales.length}
          </span>
          {scales.map((scale) => (
            <Chip key={scale.property} className={cn(props.labels.technical && "font-mono")}>
              {scale.property}
            </Chip>
          ))}
        </div>
      )}
      <WorkspaceSettingsChanges changes={props.diff.workspaceSettings} />
      <FieldLines
        diff={props.diff}
        added={props.added}
        steps={props.steps}
        labels={props.labels}
        narrow={props.narrow}
      />
      {scales.length > 0 && (
        <div className="rounded-lg bg-surface-subtle px-3 py-0.5" data-scales="">
          {scales.map((scale) => (
            <ScaleRow key={scale.property} change={scale} named narrow={props.narrow} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One block of field lines: an added element's snapshot or a changed element's fields. */
interface FieldBlock {
  readonly element: ChangedElement;
  readonly added: boolean;
  /** An added element's snapshot left fields out (`ReviewAddedElement.truncated`). */
  readonly truncated: boolean;
}

/**
 * The added elements' blocks: the snapshots of `added` in the diff's order, at most 24; outside
 * Expert mode (`technical`) without the physical details of schemas, tables and columns.
 */
function addedBlocks(
  diff: ModelDiff,
  added: ReviewAddedElements | undefined,
  technical: boolean,
): FieldBlock[] {
  if (added === undefined) return [];
  const snapshots = new Map(added.items.map((item) => [item.key, item]));
  return diff.added
    .flatMap((entry) => {
      const snapshot = snapshots.get(entry.key);
      if (snapshot === undefined) return [];
      const shown = shownFields(snapshot.fields, entry.kind, technical);
      if (shown.length === 0 && !snapshot.truncated) return [];
      const fields = shown.map((field) => addedFieldChange(field, entry.kind));
      return [{ element: { ...entry, fields }, added: true, truncated: snapshot.truncated }];
    })
    .slice(0, MAX_CHANGE_CHIPS);
}

/**
 * The field lines (`FieldRow`, as on the review page): first the fields of the added elements
 * (`added`, the review page's snapshot rows), then under "Geändert" old value → new value,
 * one `surface-subtle` block per element with fields, at most 24 of each; with more than one
 * block, each names its element first. Snapshots the bounds left out are said, as on the review
 * page: some elements without details, an element with further details.
 */
function FieldLines(props: {
  readonly diff: ModelDiff;
  readonly added: ReviewAddedElements | undefined;
  readonly steps: Parameters<typeof FieldRow>[0]["review"]["steps"];
  readonly labels: DiagnosticLabels;
  readonly narrow: boolean | undefined;
}) {
  const { t } = useTranslation();
  const { technical } = props.labels;
  const added = addedBlocks(props.diff, props.added, technical);
  // Outside Expert mode without the physical details of schemas, tables and columns.
  const changed = props.diff.changed
    .map((element) => ({
      ...element,
      fields: [...shownFields(element.fields, element.kind, technical)],
    }))
    .filter((element) => element.fields.length > 0)
    .slice(0, MAX_CHANGE_CHIPS)
    .map((element): FieldBlock => ({ element, added: false, truncated: false }));
  const blocks = [...added, ...changed];
  // Added elements without a shown snapshot: the carrier's bound, or more than the blocks shown.
  const omitted =
    props.added !== undefined &&
    (props.added.truncated ||
      props.added.items.filter((item) => item.fields.length > 0 || item.truncated).length >
        added.length);
  if (blocks.length === 0 && !omitted) return null;
  return (
    <>
      {blocks.map(({ element, ...block }) => (
        <div
          key={`${block.added ? "added" : "changed"}:${element.key}`}
          className="rounded-lg bg-surface-subtle px-3 py-0.5"
          {...(block.added ? { "data-added-fields": element.key } : { "data-fields": element.key })}
        >
          {blocks.length > 1 && (
            <p
              className={cn(
                "pt-1.5 font-medium text-[13px]",
                props.labels.technical && "font-mono text-xs",
              )}
            >
              {props.labels.element(element.key)}
            </p>
          )}
          {element.fields.map((field) => (
            <FieldRow
              key={fieldChangeKey(field)}
              change={field}
              element={block.added ? { ...element, fields: [] } : element}
              review={{ steps: props.steps }}
              names={props.labels}
              {...(block.added ? { added: true } : {})}
              {...(props.narrow === true ? { narrow: true } : {})}
            />
          ))}
          {block.truncated && (
            <p className="py-1.5 text-[13px] text-text-3" data-added-truncated={element.key}>
              {t("proposals.review.changes.addedFieldsOmitted")}
            </p>
          )}
        </div>
      ))}
      {omitted && (
        <p className="text-[13px] text-text-3" data-added-omitted="">
          {t("proposals.review.changes.addedDetailsOmitted")}
        </p>
      )}
    </>
  );
}
