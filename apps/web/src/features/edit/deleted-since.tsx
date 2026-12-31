/** What has changed of an element that a dialog deletes, since the dialog was opened (#1047): its fields from what to what, its text and its diagram. */
import { diff, type ElementKey, elementsOfKind, type ProcessKey } from "@c4visual/model";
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
  const { audience } = useAudience();
  const { opened, now } = newest;
  const isOther = element !== undefined && opened.commit !== now.commit;
  const { changes, isText } = useMemo(() => {
    if (!isOther) return { changes: undefined, isText: false };
    const all = diff(opened.model, now.model);
    const [one] = all.changed.filter(({ key }) => key === element);
    // The model knows a text by its id, which says nothing to anybody.
    const fields = (one?.fields ?? []).filter(({ path }) => path[0] !== "content");
    return {
      isText: one !== undefined && fields.length < one.fields.length,
      changes: {
        ...{ ...all, added: [], removed: [], propertyScales: [], workspaceSettings: [] },
        changed: one === undefined || fields.length === 0 ? [] : [{ ...one, fields }],
      },
    };
  }, [isOther, opened, now, element]);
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
    ...(isText ? [t("edit.since.text")] : []),
    ...(isDrawn && isRead && before.data !== there.data ? [t("edit.since.diagram")] : []),
    ...(isOther && also.length > 0 ? [t("edit.since.references", { names: also.join(", ") })] : []),
  ];
  const hasFields = changes !== undefined && changes.changed.length > 0;
  return {
    note:
      !hasFields && lines.length === 0 ? undefined : (
        <div className="flex flex-col gap-1.5" data-deleted-since="">
          {hasFields && element !== undefined && (
            <ElementChangeList
              changes={changeKeys(changes)}
              diff={changes}
              steps={{
                [element as ProcessKey]: {
                  ...stepNames(opened, element),
                  ...stepNames(now, element),
                },
              }}
              labels={diagnosticLabels(now.model, audience)}
              narrow
            />
          )}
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
