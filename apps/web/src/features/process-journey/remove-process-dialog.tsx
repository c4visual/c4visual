/**
 * „Prozess löschen“ (#264): the confirmation behind Weitere Aktionen · „Prozess löschen“ on the process
 * page. It names the process and its department, lists what still names it (`removeProcessView`:
 * the own department's `triggers`, `notTriggers` and `calls`, with the checkbox „Diese Verweise in
 * <Abteilung> mitlöschen“, on by default; another department's, which that department removes
 * itself) and what ends with it (its diagram, capability support, places on value streams), then
 * previews and sends `removeProcess` (`OperationDialog`). Once saved, the process is gone at this
 * ref: closing goes to the process list.
 */

import type { CompanyModel, ProcessKey } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogSection } from "../../components/dialog-parts";
import { useAudience } from "../../preferences/audience-provider";
import type { EditSubmitModes } from "../edit/submit";
import { OperationDialog } from "../proposals/operation-dialog";
import type { Compiled } from "../views/compiled";
import { placeText } from "./hand-offs-section";
import {
  type ProcessReference,
  type RemoveProcessView,
  removeProcessOperation,
  removeProcessView,
} from "./remove-process";

export function RemoveProcessDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: ProcessKey;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
  /** Where the focus goes when the dialog closes (`DialogContent`). */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const { currentRef } = props;
  // What the process was when the dialog opened: once the delete is saved it is gone.
  const [view] = useState(() => removeProcessView(props.compiled.model, props.process));
  const [removeReferences, setRemoveReferences] = useState(true);
  // What names it by now: a follow-up that somebody has added since is not deleted along unseen.
  const viewIn = (now: CompanyModel) => removeProcessView(now, props.process) ?? view;
  const referencesOf = (one: RemoveProcessView | undefined) => [
    ...(one?.own ?? []),
    ...(one?.others ?? []).flatMap(({ references }) => references),
  ];
  const known = new Set(referencesOf(view).map(referenceId));

  return (
    <OperationDialog
      currentRef={currentRef}
      compiled={props.compiled}
      operation={(now) =>
        removeProcessOperation(
          props.process,
          removeReferences && (viewIn(now)?.own.length ?? 0) > 0,
        )
      }
      deletes={{
        element: props.process,
        also: (now) => [
          ...new Set(
            referencesOf(viewIn(now))
              .filter((one) => !known.has(referenceId(one)))
              .map(({ name }) => name),
          ),
        ],
      }}
      title={t("explore.removeProcess.title")}
      description={t("explore.removeProcess.description", {
        process: view?.process.name ?? props.process,
        department: view?.departmentName ?? "",
      })}
      changesTitle={t("explore.removeProcess.changes")}
      modes={props.modes}
      sections={({ busy, changed, now }) => {
        const shown = viewIn(now);
        return shown === undefined ? null : (
          <>
            <References
              view={shown}
              removeReferences={removeReferences}
              onRemoveReferences={(next) => {
                changed();
                setRemoveReferences(next);
              }}
              disabled={busy}
            />
            <Ends view={shown} technical={audience === "expert"} />
          </>
        );
      }}
      onClose={props.onClose}
      onSentClosed={(submitted) => {
        // Saved at this ref (a commit, or added to the own proposal here): the page has no
        // process left.
        if (submitted.kind !== "proposal") {
          void navigate({ to: "/r/$ref/process", params: { ref: currentRef } });
        }
      }}
      onCloseAutoFocus={props.onCloseAutoFocus}
    />
  );
}

const referenceId = (reference: ProcessReference): string =>
  reference.kind === "calls"
    ? `calls:${reference.key}\n${reference.step}`
    : `${reference.kind}:${reference.key}`;

/** „Was den Prozess noch nennt“: the own department's references with the checkbox, then others'. */
function References(props: {
  readonly view: RemoveProcessView;
  readonly removeReferences: boolean;
  readonly onRemoveReferences: (next: boolean) => void;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { view } = props;
  const nothing = view.own.length === 0 && view.others.length === 0;
  return (
    <DialogSection title={t("explore.removeProcess.references.title")}>
      {nothing && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.removeProcess.references.none")}</p>
      )}
      {view.own.length > 0 && (
        <div className="flex flex-col gap-2" data-references="own">
          <ReferenceList department={view.departmentName} references={view.own} />
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={props.removeReferences}
              disabled={props.disabled}
              onChange={(event) => props.onRemoveReferences(event.currentTarget.checked)}
              aria-describedby={`${id}-hint`}
              className="mt-0.5 size-4 shrink-0 accent-accent-fill"
            />
            <span className="flex flex-col">
              <span className="font-medium text-[13px]">
                {t("explore.removeProcess.references.remove", { department: view.departmentName })}
              </span>
              <span id={`${id}-hint`} className="text-text-3 text-xs">
                {t("explore.removeProcess.references.removeHint")}
              </span>
            </span>
          </label>
        </div>
      )}
      {view.others.map((other) => (
        <div key={other.department} className="flex flex-col gap-1" data-references="other">
          <ReferenceList department={other.departmentName} references={other.references} />
          <p className="m-0 text-text-3 text-xs">
            {t("explore.removeProcess.references.other", { department: other.departmentName })}
          </p>
        </div>
      ))}
    </DialogSection>
  );
}

function ReferenceList(props: {
  readonly department: string;
  readonly references: readonly ProcessReference[];
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <span className="font-semibold text-[13px]">{props.department}</span>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
        {props.references.map((reference) => (
          <li key={referenceId(reference)}>
            {reference.kind === "calls"
              ? t("explore.removeProcess.references.calls", {
                  name: reference.name,
                  step: reference.stepName,
                })
              : t(`explore.removeProcess.references.${reference.kind}`, { name: reference.name })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** „Was mit dem Prozess endet“: its diagram, capability support and places on value streams. */
function Ends(props: { readonly view: RemoveProcessView; readonly technical: boolean }) {
  const { t } = useTranslation();
  const { view } = props;
  const lines: string[] = [];
  if (view.bpmnFile !== undefined) {
    lines.push(
      props.technical
        ? t("explore.removeProcess.ends.diagramFile", { file: view.bpmnFile })
        : t("explore.removeProcess.ends.diagram"),
    );
  }
  if (view.capabilities.length > 0) {
    lines.push(
      t("explore.removeProcess.ends.capabilities", {
        capabilities: view.capabilities.join(", "),
      }),
    );
  }
  if (view.places.length > 0) {
    lines.push(
      t("explore.removeProcess.ends.stages", { stages: view.places.map(placeText).join(", ") }),
    );
  }
  if (view.documents.length > 0) {
    lines.push(t("explore.removeProcess.ends.documents", { documents: view.documents.join(", ") }));
  }
  return (
    <DialogSection title={t("explore.removeProcess.ends.title")}>
      {lines.length === 0 ? (
        <p className="m-0 text-[13px] text-text-3">{t("explore.removeProcess.ends.nothing")}</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </DialogSection>
  );
}
