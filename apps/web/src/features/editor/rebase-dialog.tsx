import type { RefInfo, WorkspaceResponse } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { Chip } from "../views/ui/panel";
import {
  defaultResolutions,
  planRebase,
  type RebaseFile,
  type Resolution,
  type Resolutions,
  resolutionsFor,
  unresolvedPaths,
} from "./rebase";
import type { WorkingCopyStore } from "./working-copy-store";

export interface RebaseDialogProps {
  /** The working copy, based on an older commit of the ref. */
  readonly store: WorkingCopyStore | undefined;
  /** The ref's new head; the dialog shows while both are there and `open` is set. */
  readonly upstream: WorkspaceResponse | undefined;
  readonly open: boolean;
  readonly currentRef: string;
  /** "Abbrechen": nothing changes, saving waits for the update. */
  readonly onCancel: () => void;
  /** "Aktualisieren" with a resolution for every conflict. */
  readonly onUpdate: (resolutions: Resolutions) => void;
}

/**
 * "<ref> wurde inzwischen geändert" (Editor designs, 520px): the ref moved since the working copy
 * was loaded, on a save (`ref_changed`) or when a new head arrived. It names the new head and the
 * loaded commit, then every file that changed: "nur bei Ihnen geändert" (bleibt), "nur in <ref>
 * geändert" (wird übernommen) and "auf beiden Seiten geändert" in a bordered box with "Meine
 * Fassung | Fassung aus <ref> | Im Vergleich bearbeiten" (the comparison is the default where it
 * is offered, `resolutionsFor`). Conflicts are not findings: neutral chips, no severity colours.
 */
export function RebaseDialog(props: RebaseDialogProps) {
  const { store, upstream } = props;
  const open = props.open && store !== undefined && upstream !== undefined;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onCancel()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[520px] flex-col">
        {open && (
          <RebaseFlow
            key={JSON.stringify([upstream.commit, store.base])}
            {...props}
            store={store}
            upstream={upstream}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const CHANGE_ORDER = { conflict: 0, mine: 1, theirs: 2 } as const;

function RebaseFlow(
  props: RebaseDialogProps & {
    readonly store: WorkingCopyStore;
    readonly upstream: WorkspaceResponse;
  },
) {
  const { t } = useTranslation();
  const { store, upstream } = props;
  const ref = refDisplayName(props.currentRef);
  const plan = useMemo(() => planRebase(store, upstream), [store, upstream]);
  const refs = useRefs();
  const head = refHead(refs.data?.refs, props.currentRef, plan.to);
  const [resolutions, setResolutions] = useState<Resolutions>(() => defaultResolutions(plan));
  const unresolved = unresolvedPaths(plan, resolutions);
  // Conflicts first, then the kept files, then those taken over (the designs' order).
  const files = [...plan.files].sort((a, b) => CHANGE_ORDER[a.change] - CHANGE_ORDER[b.change]);
  const commit = <span className="font-mono text-xs" />;

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("editor.rebase.title", { ref })}</DialogTitle>
        <DialogDescription className="mt-1 text-text-2">
          <MovedText currentRef={props.currentRef} commit={plan.to} head={head} />{" "}
          <Trans
            i18nKey={plan.from === null ? "editor.rebase.workedOnEmpty" : "editor.rebase.workedOn"}
            values={{ commit: shortCommit(plan.from ?? "") }}
            components={{ commit }}
          />
        </DialogDescription>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <Section title={t("editor.rebase.files")}>
          {files.length === 0 ? (
            <p className="text-[13px] text-text-3">{t("editor.rebase.noFiles", { ref })}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {files.map((file) =>
                file.change === "conflict" ? (
                  <ConflictRow
                    key={file.path}
                    file={file}
                    refName={ref}
                    resolution={resolutions[file.path]}
                    onResolve={(resolution) =>
                      setResolutions((current) => ({ ...current, [file.path]: resolution }))
                    }
                  />
                ) : (
                  <li key={file.path} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{file.path}</span>
                    <Chip>{t(`editor.rebase.change.${file.change}`, { ref })}</Chip>
                    <span className="text-[13px] text-text-2">
                      {t(`editor.rebase.outcome.${file.change}`)}
                    </span>
                  </li>
                ),
              )}
            </ul>
          )}
        </Section>
        <p className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
          <Trans
            i18nKey="editor.rebase.note"
            values={{ commit: shortCommit(plan.to ?? "") }}
            components={{ commit }}
          />
        </p>
        {unresolved.length > 0 && (
          <p role="status" className="text-[13px] text-text-3">
            {t("editor.rebase.unresolved")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onCancel}>{t("editor.rebase.cancel")}</Button>
        <Button
          variant="primary"
          disabled={unresolved.length > 0}
          onClick={() => props.onUpdate(resolutions)}
        >
          {t("editor.rebase.update")}
        </Button>
      </div>
    </>
  );
}

/** The Intl locale of the UI language, as the rest of the app formats dates. */
function intlLocale(locale: Locale): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/**
 * The ref list's entry of `ref` once it lists `commit` as the ref's head: who moved it there
 * and when (`RefInfo.author`, `committedAt`). `undefined` while the list has an older head.
 */
export function refHead(
  refs: readonly RefInfo[] | undefined,
  ref: string,
  commit: string | null,
): RefInfo | undefined {
  return refs?.find((info) => info.name === ref && info.commit === commit);
}

/**
 * The author name is client text (any `git commit --author` that was pushed), the ref name a
 * scenario's: both go into the sentence escaped and are shown unescaped, so markup in them stays
 * text (as the audit and consent pages do).
 */
const ESCAPED = { interpolation: { escapeValue: true } } as const;

/**
 * Who moved the ref when, as far as the client knows (Editor design: "Sabine Krüger hat main um
 * 10:42 auf 9b31e07 gesetzt"): the head's author and time from the ref list (`head`, once
 * the list has the new head), the date too when it was not today; without an author name just
 * the time; before the list has the new head just the commit ("main steht jetzt auf …"). Also the
 * process editor's dialog.
 */
export function MovedText(props: {
  readonly currentRef: string;
  /** The ref's new head. */
  readonly commit: string | null;
  /** The ref list's entry for that head (`refHead`). */
  readonly head: RefInfo | undefined;
}) {
  const { locale } = useLocale();
  const { head } = props;
  const ref = refDisplayName(props.currentRef);
  const commit = shortCommit(props.commit ?? "");
  const components = { commit: <span className="font-mono text-xs" /> };
  if (head === undefined) {
    return (
      <Trans
        i18nKey="editor.rebase.moved"
        values={{ ref, commit }}
        components={components}
        tOptions={ESCAPED}
      />
    );
  }
  const author = head.author.trim();
  const named = author !== "";
  const at = new Date(head.committedAt);
  const intl = intlLocale(locale);
  const time = new Intl.DateTimeFormat(intl, { hour: "2-digit", minute: "2-digit" }).format(at);
  const today = at.toDateString() === new Date().toDateString();
  if (today) {
    return (
      <Trans
        i18nKey={named ? "editor.rebase.movedByAt" : "editor.rebase.movedAt"}
        values={{ ref, commit, time, author }}
        components={components}
        tOptions={ESCAPED}
      />
    );
  }
  const date = new Intl.DateTimeFormat(intl, {
    day: locale === "en" ? "numeric" : "2-digit",
    month: locale === "en" ? "short" : "2-digit",
    year: "numeric",
  }).format(at);
  return (
    <Trans
      i18nKey={named ? "editor.rebase.movedByOn" : "editor.rebase.movedOn"}
      values={{ ref, commit, time, date, author }}
      components={components}
      tOptions={ESCAPED}
    />
  );
}

/**
 * A file changed on both sides: the path in 600 and the chip, inside a bordered box with the
 * segmented control of its resolutions and a 12px line saying what the choice does. The process
 * editor's rebase dialog shows its `.bpmn` with it too.
 */
export function ConflictRow(props: {
  readonly file: RebaseFile;
  readonly refName: string;
  readonly resolution: Resolution | undefined;
  readonly onResolve: (resolution: Resolution) => void;
}) {
  const { t } = useTranslation();
  const { file, resolution, refName } = props;
  const hintId = useId();
  const choices = resolutionsFor(file);
  const hint =
    resolution !== undefined
      ? t(`editor.rebase.hint.${resolution}`, { ref: refName })
      : file.path.endsWith(".bpmn")
        ? t("editor.rebase.hint.bpmn")
        : file.mine === undefined
          ? t("editor.rebase.hint.deletedMine")
          : t("editor.rebase.hint.deletedTheirs", { ref: refName });
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border-control px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-xs">{file.path}</span>
        <Chip>{t("editor.rebase.change.conflict")}</Chip>
      </div>
      <FileChoice
        label={t("editor.rebase.resolutionGroup", { path: file.path })}
        describedBy={hintId}
        choices={choices}
        value={resolution}
        labelOf={(choice) => t(`editor.rebase.resolution.${choice}`, { ref: refName })}
        onChange={props.onResolve}
      />
      <p id={hintId} className="text-text-muted text-xs leading-[18px]">
        {hint}
      </p>
    </li>
  );
}

/**
 * The segmented control of a file's versions ("Meine Fassung | Fassung aus main | …"), toggle
 * buttons as the mode switcher. Also the process editor's choice of a diagram.
 */
export function FileChoice<Choice extends string>(props: {
  readonly label: string;
  /** The id of the hint below the control. */
  readonly describedBy: string;
  readonly choices: readonly Choice[];
  readonly value: Choice | undefined;
  readonly labelOf: (choice: Choice) => string;
  readonly onChange: (choice: Choice) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a segmented control of toggle buttons, as the mode switcher; a fieldset would draw a legend
    <div
      role="group"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      className="inline-flex min-w-0 flex-wrap gap-0.5 self-start rounded-xl bg-track p-[3px]"
    >
      {props.choices.map((choice) => {
        const active = choice === props.value;
        return (
          <button
            key={choice}
            type="button"
            aria-pressed={active}
            data-resolution={choice}
            onClick={() => props.onChange(choice)}
            className={cn(
              "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
              active
                ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                : "text-text-2 hover:text-text",
            )}
          >
            {props.labelOf(choice)}
          </button>
        );
      })}
    </div>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}
