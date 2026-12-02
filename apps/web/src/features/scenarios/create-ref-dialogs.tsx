import { type RefInfo, ROUTES, SNAPSHOT_NOTE_MAX } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { callApi, refsQuery } from "../../lib/api";
import { cn } from "../../lib/utils";
import { choiceClass } from "../edit/fields";
import { refCreated } from "./queries";
import {
  type NameProblem,
  nameProblem,
  refSlugOf,
  snapshotDate,
  snapshotTakenAt,
  type WriteProblem,
  writeProblem,
} from "./scenarios";

/** The fields of the 520px dialogs (ScenarioRefs design): a text input, a textarea, a label. */
export const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-error-line";

export const TEXTAREA =
  "w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5";

export const LABEL = "font-medium text-[13px] leading-[19px]";

/** Header, body and footer of the dialogs (520px; ScenarioRefs design). */
export function RefDialogHeader(props: {
  readonly title: string;
  readonly description: ReactNode;
}) {
  return (
    <div className="border-border border-b px-[18px] py-3.5">
      <DialogTitle>{props.title}</DialogTitle>
      <DialogDescription className="mt-1 leading-5">{props.description}</DialogDescription>
    </div>
  );
}

/** A refusal inside a dialog: a neutral note (`surface-subtle`), as the proposal dialogs say it. */
export function ProblemNote(props: { readonly children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      {props.children}
    </p>
  );
}

/**
 * The name field of both create dialogs: the typed name, and below it the final name
 * (`scenario/<slug>`, `snapshot/<slug>`) as typed, or the field error of the editor's file
 * dialogs once something was typed or a submit was tried.
 */
function NameField(props: {
  readonly id: string;
  readonly prefix: "scenario" | "snapshot";
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly problem: NameProblem | undefined;
}) {
  const { t } = useTranslation();
  const slug = refSlugOf(props.value);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className={LABEL}>
        {t("scenarios.create.name")}
      </label>
      <input
        id={props.id}
        type="text"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        aria-invalid={props.problem !== undefined}
        aria-describedby={`${props.id}-hint`}
        autoComplete="off"
        className={INPUT}
      />
      <p
        id={`${props.id}-hint`}
        role={props.problem === undefined ? undefined : "alert"}
        className={cn(
          "text-[13px] leading-[19px]",
          props.problem === undefined ? "text-text-3" : "text-error-text",
        )}
      >
        {props.problem === "empty" ? (
          t("scenarios.create.nameEmpty")
        ) : props.problem === "taken" ? (
          t("scenarios.create.nameTaken")
        ) : (
          <Trans
            i18nKey="scenarios.create.finalName"
            values={{ name: `${props.prefix}/${slug === "" ? "…" : slug}` }}
            components={{ name: <span className="font-mono text-xs" /> }}
          />
        )}
      </p>
    </div>
  );
}

/**
 * The state both create dialogs share: the name, whether a submit was tried, the request and
 * its refusal. A `conflict` (the name exists already) is the name field's error; everything else
 * a note above the footer.
 */
function useCreate(props: {
  readonly prefix: "scenario" | "snapshot";
  readonly refs: readonly RefInfo[];
  readonly call: (slug: string) => Promise<RefInfo>;
  readonly onCreated: (ref: RefInfo) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<{ slug: string; problem: WriteProblem } | undefined>();
  const mutation = useMutation({ mutationFn: props.call });
  const slug = refSlugOf(name);
  const takenNow = refused?.problem.kind === "taken" && refused.slug === slug;
  const typedProblem = takenNow ? "taken" : nameProblem(slug, props.prefix, props.refs);
  // A problem shows once something was typed or a submit was tried, not on the untouched field.
  const problem = !submitted && name === "" ? undefined : typedProblem;
  const note =
    refused !== undefined && refused.problem.kind === "note" ? refused.problem.key : undefined;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (typedProblem !== undefined || mutation.isPending) return;
    setRefused(undefined);
    try {
      const created = await mutation.mutateAsync(slug);
      await refCreated(queryClient, created);
      props.onCreated(created);
    } catch (error) {
      const next = writeProblem(error, "create");
      setRefused({ slug, problem: next });
      if (next.kind === "note" && next.key === "notFound") {
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      }
    }
  };
  return { name, setName, problem, note, submit, pending: mutation.isPending };
}

function Footer(props: { readonly pending: boolean; readonly onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
      <Button onClick={props.onCancel}>{t("scenarios.create.cancel")}</Button>
      <Button type="submit" variant="primary" disabled={props.pending}>
        {t(props.pending ? "scenarios.create.creating" : "scenarios.create.create")}
      </Button>
    </div>
  );
}

/** What the "Szenario anlegen" dialog starts from: `main`, or a snapshot ("Szenario daraus anlegen"). */
export interface CreateScenarioState {
  readonly from: string;
}

/**
 * "Szenario anlegen" (ScenarioRefs design): Name with its final name `scenario/<slug>`, and the
 * Ausgangsstand, `main` or a snapshot (preselected from a snapshot row). Creates the scenario
 * (`POST /api/v1/scenarios`) and hands the new ref over, which the switcher then opens.
 */
export function CreateScenarioDialog(props: {
  readonly state: CreateScenarioState | undefined;
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCreated: (ref: RefInfo) => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={props.state !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
        {props.state !== undefined && (
          // A new key per opening, so the fields start empty and from the chosen Ausgangsstand.
          <CreateScenarioBody key={props.state.from} {...props} from={props.state.from} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateScenarioBody(props: {
  readonly from: string;
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCreated: (ref: RefInfo) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const snapshots = props.refs.filter((ref) => ref.kind === "snapshot");
  const [source, setSource] = useState<"main" | "snapshot">(
    props.from === "main" ? "main" : "snapshot",
  );
  const [snapshot, setSnapshot] = useState(
    props.from !== "main" ? props.from : (snapshots[0]?.name ?? ""),
  );
  const from = source === "main" ? "main" : snapshot;
  const create = useCreate({
    prefix: "scenario",
    refs: props.refs,
    call: (slug) => callApi(ROUTES.createScenario, { body: { name: slug, from } }),
    onCreated: props.onCreated,
  });

  // A native radio (arrow keys move between the two) drawn as the design's choice button.
  const radio = (value: "main" | "snapshot", label: string, disabled = false) => {
    const checked = source === value;
    return (
      <label
        className={cn(
          choiceClass(checked),
          disabled && "cursor-not-allowed opacity-50 hover:bg-surface",
        )}
      >
        <input
          type="radio"
          name={`${id}-from`}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={() => setSource(value)}
          className="sr-only"
        />
        {label}
      </label>
    );
  };

  return (
    <form onSubmit={(event) => void create.submit(event)} noValidate>
      <RefDialogHeader
        title={t("scenarios.scenario.title")}
        description={t("scenarios.scenario.description")}
      />
      <div className="flex flex-col gap-4 px-[18px] py-4">
        <NameField
          id={`${id}-name`}
          prefix="scenario"
          value={create.name}
          onChange={create.setName}
          problem={create.problem}
        />
        <div className="flex flex-col gap-2">
          <span id={`${id}-from`} className={LABEL}>
            {t("scenarios.scenario.from")}
          </span>
          <div role="radiogroup" aria-labelledby={`${id}-from`} className="flex flex-wrap gap-2">
            {radio("main", t("scenarios.scenario.fromMain"))}
            {radio("snapshot", t("scenarios.scenario.fromSnapshot"), snapshots.length === 0)}
          </div>
          <select
            aria-label={t("scenarios.scenario.snapshot")}
            disabled={source !== "snapshot"}
            value={snapshot}
            onChange={(event) => setSnapshot(event.currentTarget.value)}
            className="min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text disabled:bg-surface-subtle disabled:text-text-muted"
          >
            {snapshots.map((ref) => (
              <option key={ref.name} value={ref.name}>
                {t("scenarios.scenario.snapshotOption", {
                  name: ref.name,
                  date: snapshotDate(snapshotTakenAt(ref), i18n.language),
                })}
              </option>
            ))}
          </select>
        </div>
        {create.note !== undefined && (
          <ProblemNote>{t(`scenarios.errors.${create.note}`)}</ProblemNote>
        )}
      </div>
      <Footer pending={create.pending} onCancel={props.onClose} />
    </form>
  );
}

/**
 * "Snapshot anlegen" (ScenarioRefs design): Name with its final name `snapshot/<slug>` shown
 * before "Anlegen", "Notiz (optional)", and the neutral note that a snapshot cannot be changed or
 * deleted. Freezes the head of `source` (`main` or a scenario: `POST /api/v1/snapshots`).
 */
export function CreateSnapshotDialog(props: {
  /** The ref shown, `main` or a scenario; `undefined` while the dialog is closed. */
  readonly source: string | undefined;
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCreated: (ref: RefInfo) => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={props.source !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
        {props.source !== undefined && (
          <CreateSnapshotBody key={props.source} {...props} source={props.source} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateSnapshotBody(props: {
  readonly source: string;
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCreated: (ref: RefInfo) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [note, setNote] = useState("");
  const create = useCreate({
    prefix: "snapshot",
    refs: props.refs,
    call: (slug) => {
      const text = note.trim();
      return callApi(ROUTES.createSnapshot, {
        body: { name: slug, ref: props.source, ...(text === "" ? {} : { note: text }) },
      });
    },
    onCreated: props.onCreated,
  });
  return (
    <form onSubmit={(event) => void create.submit(event)} noValidate>
      <RefDialogHeader
        title={t("scenarios.snapshot.title")}
        description={t("scenarios.snapshot.description", { ref: props.source })}
      />
      <div className="flex flex-col gap-4 px-[18px] py-4">
        <NameField
          id={`${id}-name`}
          prefix="snapshot"
          value={create.name}
          onChange={create.setName}
          problem={create.problem}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-note`} className={LABEL}>
            {t("scenarios.snapshot.note")}
          </label>
          <textarea
            id={`${id}-note`}
            rows={2}
            maxLength={SNAPSHOT_NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
            className={TEXTAREA}
          />
        </div>
        <div
          role="note"
          className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
        >
          <Trans
            i18nKey="scenarios.snapshot.permanent"
            values={{ ref: props.source }}
            components={{ b: <b className="text-text" /> }}
          />
        </div>
        {create.note !== undefined && (
          <ProblemNote>{t(`scenarios.errors.${create.note}`)}</ProblemNote>
        )}
      </div>
      <Footer pending={create.pending} onCancel={props.onClose} />
    </form>
  );
}
