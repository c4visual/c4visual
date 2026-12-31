/** What has changed of an element that a dialog deletes, since the dialog was opened (#1047): its fields from what to what, its text and its diagram. */
import { diff, type ElementKey, elementsOfKind, type ModelDiff } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels } from "../diagnostics/render";
import { changeKeys, ElementChangeList } from "../proposals/element-changes";
import { workspaceFileQuery } from "../views/compiled";
import { findElement } from "../views/text";
import type { EditBase, Newest } from "./newest";

/** The names of the process's steps, for the lines about them. */
const stepNames = ({ model }: EditBase, key: ElementKey) =>
  Object.fromEntries(
    elementsOfKind(model, "process")
      .filter((process) => process.key === key)
      .flatMap(({ steps }) => steps.map(({ id, name }) => [id, name ?? id])),
  );

export interface ElementsSince {
  /** The elements with their changed fields. */
  readonly changes: ModelDiff;
  /** The text of one of them is another one. */
  readonly isText: boolean;
}

/** The element or a part of it: a module of a system, a group or a field of an object. */
const isPartOf = (key: ElementKey, whole: ElementKey): boolean =>
  key === whole ||
  key.startsWith(`${whole}.`) ||
  // A field has a namespace of its own: `field:lager.liste.nr` of `data:lager.liste`.
  (whole.startsWith("data:") && key.startsWith(`field:${whole.slice("data:".length)}.`));

/** What has changed of `elements` and their parts since the form was opened: every field the model has. `undefined`: nothing. */
export function elementsSince(
  { opened, now }: Pick<Newest, "opened" | "now">,
  elements: readonly ElementKey[],
): ElementsSince | undefined {
  if (elements.length === 0 || opened.commit === now.commit) return undefined;
  const all = diff(opened.model, now.model);
  const isMine = ({ key }: { readonly key: ElementKey }) =>
    elements.some((element) => isPartOf(key, element));
  const [mine, added, removed] = [
    all.changed.filter(isMine),
    all.added.filter(isMine),
    all.removed.filter(isMine),
  ];
  if (mine.length + added.length + removed.length === 0) return undefined;
  // The model knows a text by its id, which says nothing to anybody.
  const changed = mine
    .map((one) => ({ ...one, fields: one.fields.filter(({ path }) => path[0] !== "content") }))
    .filter(({ fields }) => fields.length > 0);
  return {
    changes: { ...all, added, removed, propertyScales: [], workspaceSettings: [], changed },
    isText: mine.some(({ fields }) => fields.some(({ path }) => path[0] === "content")),
  };
}

/** Each changed field from what to what, as „Mein Bereich“ draws the changes of a preview. */
export function ChangedFields(props: { readonly newest: Newest; readonly changes: ModelDiff }) {
  const { audience } = useAudience();
  const { opened, now } = props.newest;
  return (
    <ElementChangeList
      changes={changeKeys(props.changes)}
      diff={props.changes}
      steps={Object.fromEntries(
        props.changes.changed.map(({ key }) => [
          key,
          { ...stepNames(opened, key), ...stepNames(now, key) },
        ]),
      )}
      labels={diagnosticLabels(now.model, audience)}
      narrow
    />
  );
}

export interface DeletedSince {
  /** For `Since.element`; `undefined`: nothing has changed. */
  readonly note: ReactNode | undefined;
  /** The diagram is still read: nothing is deleted before. */
  readonly isAsking: boolean;
  /** It cannot be read; reads it again. */
  readonly unread: { readonly error: unknown; readonly retry: () => void } | undefined;
}

export function useDeletedSince(
  newest: Newest,
  element: ElementKey | undefined,
  /** Said as well, as the names that refer to it by now. */
  also: readonly string[] = [],
): DeletedSince {
  const { t } = useTranslation();
  const { opened, now } = newest;
  const isOther = element !== undefined && opened.commit !== now.commit;
  const since = useMemo(
    () => (element === undefined ? undefined : elementsSince({ opened, now }, [element])),
    [opened, now, element],
  );
  const drawingIn = ({ model }: EditBase) => {
    const one = element === undefined ? undefined : findElement(model, element);
    return one?.kind === "process" ? one.bpmnFile : undefined;
  };
  // Not in the model. Another file is a changed field already.
  const drawing = drawingIn(opened);
  const isDrawn = isOther && drawing !== undefined && drawing === drawingIn(now);
  const before = useQuery({
    ...workspaceFileQuery(opened.commit, drawing ?? ""),
    enabled: isDrawn,
  });
  const there = useQuery({ ...workspaceFileQuery(now.commit, drawing ?? ""), enabled: isDrawn });
  const failed = [before, there].find((query) => query.isError);
  const isRead = before.data !== undefined && there.data !== undefined;
  const lines = [
    ...(since?.isText ? [t("edit.since.text")] : []),
    ...(isDrawn && isRead && before.data !== there.data ? [t("edit.since.diagram")] : []),
    ...(isOther && also.length > 0 ? [t("edit.since.references", { names: also.join(", ") })] : []),
  ];
  const hasFields =
    since !== undefined &&
    since.changes.changed.length + since.changes.added.length + since.changes.removed.length > 0;
  return {
    note:
      !hasFields && lines.length === 0 ? undefined : (
        <div className="flex flex-col gap-1.5" data-deleted-since="">
          {hasFields && <ChangedFields newest={newest} changes={since.changes} />}
          {lines.map((line) => (
            <p key={line} className="m-0">
              {line}
            </p>
          ))}
        </div>
      ),
    isAsking: isDrawn && !isRead && failed === undefined,
    unread:
      !isDrawn || failed === undefined
        ? undefined
        : {
            error: failed.error,
            retry: () => {
              for (const query of [before, there]) if (query.isError) void query.refetch();
            },
          },
  };
}
