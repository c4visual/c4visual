import type { RefInfo } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, GitBranchIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { offersDemoRefs } from "../../features/demo/demo-refs-load";
import { DemoRefsLoadDialog } from "../../features/demo/demo-refs-load-dialog";
import { ArchiveScenarioDialog } from "../../features/scenarios/archive-scenario-dialog";
import {
  ArchivedScenarios,
  useOpenedArchive,
  useOpenedArchiveName,
} from "../../features/scenarios/archived-scenarios";
import {
  CreateScenarioDialog,
  CreateSnapshotDialog,
} from "../../features/scenarios/create-ref-dialogs";
import { ProposeScenarioDialog } from "../../features/scenarios/propose-scenario-dialog";
import { archivedScenariosQuery } from "../../features/scenarios/queries";
import { RefreshScenarioDialog } from "../../features/scenarios/refresh-scenario-dialog";
import {
  canManageRefs,
  compareTarget,
  type RefGroup,
  refGroups,
  snapshotDate,
  snapshotSource,
  snapshotTakenAt,
} from "../../features/scenarios/scenarios";
import { useRefs, useSession } from "../../lib/api";
import { REF_KIND_LABELS, refDisplayKind, refDisplayName } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { useRefNavigation } from "./use-ref-navigation";

/**
 * The kind of a ref in words, as the ScenarioRefs design names it: "Ist-Stand" for main, "Soll"
 * for a scenario, "Stand" for a snapshot, "Änderungsvorschlag"; "Commit" for a commit id.
 */
function useRefKindLabel(): (ref: string) => string {
  const { t } = useTranslation();
  return (ref) => {
    const kind = refDisplayKind(ref);
    if (kind === undefined) return "";
    if (kind === "commit") return t("shell.ref.commit");
    return t(kind === "scenario" ? "ref.toBe" : REF_KIND_LABELS[kind]);
  };
}

/**
 * How the switcher names a ref: its name and kind ("main · Ist-Stand"), or for an open proposal
 * its number and title from `RefInfo.proposal` ("#10 · <title>", docs/design/README.md "Prüfung").
 */
function refLabel(
  ref: string,
  info: RefInfo | undefined,
  kindLabel: (ref: string) => string,
): { readonly name: string; readonly detail: string } {
  if (info?.proposal !== undefined) {
    return { name: `#${info.proposal.number}`, detail: info.proposal.title };
  }
  return { name: refDisplayName(ref), detail: kindLabel(ref) };
}

const GROUP_LABELS = {
  main: "scenarios.switcher.groups.main",
  scenario: "scenarios.switcher.groups.scenario",
  snapshot: "scenarios.switcher.groups.snapshot",
  proposal: "scenarios.switcher.groups.proposal",
  demo: "scenarios.switcher.groups.demo",
} as const satisfies Record<RefGroup, string>;

/** The 36px secondary buttons of a row ("Archivieren", "Vergleichen", …). */
const ROW_BUTTON = "min-h-9 px-2.5";

/** Which dialog of the switcher is open. */
type SwitcherDialog =
  | { readonly kind: "scenario"; readonly from: string }
  | { readonly kind: "snapshot"; readonly source: string }
  | { readonly kind: "archive"; readonly scenario: string }
  | { readonly kind: "propose"; readonly scenario: string }
  | { readonly kind: "refresh"; readonly scenario: string }
  | { readonly kind: "demo" };

/**
 * Shows the ref of the URL and, in a popover (ScenarioRefs design, 520px), the managed refs
 * (`GET /api/v1/refs`) in the groups Ist-Stand, Szenarien, Snapshots and Vorschläge; picking one
 * opens the same page at that ref. Snapshot rows show date, author and note with "Vergleichen".
 * Experts and admins also get "Szenario anlegen" and "Snapshot anlegen" in the footer,
 * "Szenario daraus anlegen" on snapshot rows and "Aktualisieren aus …", "Als Vorschlag
 * für main" and "Archivieren" on scenario rows (ADR-0008; the server checks the role again); a
 * created ref or proposal opens at once. Admins also get "Beispielunternehmen daneben laden" while
 * no demo ref exists (ADR-0035); the demo refs are listed last, under "Demo", without row
 * actions: they are read-only. An opened archive head (a commit URL) is named for Experts and
 * admins by its scenario and generation with "archiviert am …" (`useOpenedArchive`).
 */
export function RefSwitcher({ currentRef }: { readonly currentRef: string }) {
  const { t, i18n } = useTranslation();
  const refs = useRefs();
  const session = useSession();
  const kindLabel = useRefKindLabel();
  const opened = useOpenedArchive(currentRef);
  const archiveName = useOpenedArchiveName();
  const switchRef = useRefNavigation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<SwitcherDialog | undefined>();
  const trigger = useRef<HTMLButtonElement>(null);
  const manage = canManageRefs(session.data?.role);
  const archives = useQuery({ ...archivedScenariosQuery, enabled: manage && open });
  const demo = offersDemoRefs(session.data?.role, refs.data?.refs);
  const current = refs.data?.refs.find((ref) => ref.name === currentRef);
  // An archive's head names its scenario and generation, not a bare commit.
  const { name, detail: kind } =
    opened === undefined
      ? refLabel(currentRef, current, kindLabel)
      : {
          name: archiveName(opened),
          detail:
            opened.archivedAt === null
              ? t("scenarios.archived.archivedState")
              : t("scenarios.archived.archivedOn", {
                  date: snapshotDate(opened.archivedAt, i18n.language),
                }),
        };
  const source = snapshotSource(currentRef);
  const known = refs.data?.refs ?? [];
  const groups = [...refGroups(known)];
  if (
    manage &&
    !groups.some((group) => group.kind === "scenario") &&
    (archives.isFetching || archives.isError || (archives.data?.archives.length ?? 0) > 0)
  ) {
    groups.splice(groups[0]?.kind === "main" ? 1 : 0, 0, { kind: "scenario", refs: [] });
  }

  const choose = (ref: string) => {
    setOpen(false);
    switchRef(ref);
  };
  const openDialog = (next: SwitcherDialog) => {
    setOpen(false);
    setDialog(next);
  };
  const closeDialog = () => setDialog(undefined);
  // The element that opened a dialog sat in the popover, which is gone: focus the trigger.
  const focusTrigger = (event: Event) => {
    event.preventDefault();
    trigger.current?.focus();
  };
  const compare = (snapshot: string) => {
    setOpen(false);
    const target = compareTarget(currentRef, snapshot);
    void navigate({
      to: "/r/$ref/landscape",
      params: { ref: target.ref },
      // The direct comparison with "Änderungen zeigen" on and its side list open.
      search: { compare: target.compare, changes: true, changeList: true },
    });
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            className="min-w-0 shrink @max-[560px]:gap-1 @max-[560px]:px-1.5"
            title={t("shell.ref.label", { name, kind })}
            aria-label={t("shell.ref.label", { name, kind })}
          >
            <GitBranchIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            <span className="min-w-0 max-w-80 truncate">
              <b>{name}</b> · {kind}
            </span>
            <ChevronDownIcon aria-hidden="true" className="size-4 text-text-muted" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t("scenarios.switcher.label")}
          className="w-[520px] max-w-[calc(100vw-32px)]"
        >
          <div className="p-1">
            {refs.isPending ? (
              <StateLine>{t("shell.ref.loading")}</StateLine>
            ) : refs.isError ? (
              <StateLine>{t("shell.ref.error")}</StateLine>
            ) : refs.data.refs.length === 0 && groups.length === 0 ? (
              <StateLine>{t("shell.ref.empty")}</StateLine>
            ) : (
              groups.map((group, index) => (
                <Group key={group.kind} label={t(GROUP_LABELS[group.kind])} first={index === 0}>
                  {group.refs.map((ref) => {
                    const label = refLabel(ref.name, ref, kindLabel);
                    const isCurrent = ref.name === currentRef;
                    if (ref.kind === "snapshot") {
                      return (
                        <SnapshotRow
                          key={ref.name}
                          info={ref}
                          label={label}
                          current={isCurrent}
                          manage={manage}
                          onChoose={() => choose(ref.name)}
                          onCreateScenario={() => openDialog({ kind: "scenario", from: ref.name })}
                          onCompare={() => compare(ref.name)}
                        />
                      );
                    }
                    return (
                      <div
                        key={ref.name}
                        data-ref={ref.name}
                        className={cn(
                          "flex min-h-11 flex-wrap items-center gap-2 rounded-lg py-1 pr-1 pl-2.5",
                          isCurrent ? "bg-accent-tint" : "hover:bg-surface-subtle",
                        )}
                      >
                        <RefButton
                          label={label}
                          current={isCurrent}
                          onChoose={() => choose(ref.name)}
                        />
                        {isCurrent && <CurrentCheck />}
                        {manage && ref.kind === "scenario" && (
                          <>
                            <Button
                              className={ROW_BUTTON}
                              onClick={() => openDialog({ kind: "refresh", scenario: ref.name })}
                            >
                              {t("scenarios.refresh.from.button")}
                            </Button>
                            <Button
                              className={ROW_BUTTON}
                              onClick={() => openDialog({ kind: "propose", scenario: ref.name })}
                            >
                              {t("scenarios.switcher.propose")}
                            </Button>
                            <Button
                              className={ROW_BUTTON}
                              onClick={() => openDialog({ kind: "archive", scenario: ref.name })}
                            >
                              {t("scenarios.switcher.archive")}
                            </Button>
                          </>
                        )}
                      </div>
                    );
                  })}
                  {manage && group.kind === "scenario" && (
                    <ArchivedScenarios
                      archives={archives.data?.archives ?? []}
                      loading={archives.isPending}
                      failed={archives.isError}
                      onChoose={choose}
                    />
                  )}
                </Group>
              ))
            )}
          </div>
          {(manage || demo) && refs.isSuccess && (
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              {/* The approved buttons first (ScenarioRefs design); the demo's after them. */}
              {manage && (
                <Button onClick={() => openDialog({ kind: "scenario", from: "main" })}>
                  {t("scenarios.switcher.createScenario")}
                </Button>
              )}
              {manage && source !== undefined && (
                <Button onClick={() => openDialog({ kind: "snapshot", source })}>
                  {t("scenarios.switcher.createSnapshot")}
                </Button>
              )}
              {demo && (
                <Button onClick={() => openDialog({ kind: "demo" })}>
                  {t("scenarios.switcher.loadDemo")}
                </Button>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
      <CreateScenarioDialog
        state={dialog?.kind === "scenario" ? dialog : undefined}
        refs={known}
        onClose={closeDialog}
        onCreated={(ref) => {
          closeDialog();
          switchRef(ref.name);
        }}
        onCloseAutoFocus={focusTrigger}
      />
      <CreateSnapshotDialog
        source={dialog?.kind === "snapshot" ? dialog.source : undefined}
        refs={known}
        onClose={closeDialog}
        onCreated={(ref) => {
          closeDialog();
          switchRef(ref.name);
        }}
        onCloseAutoFocus={focusTrigger}
      />
      <ArchiveScenarioDialog
        scenario={dialog?.kind === "archive" ? dialog.scenario : undefined}
        onClose={closeDialog}
        onArchived={(ref) => {
          closeDialog();
          if (ref === currentRef) switchRef("main");
        }}
        onCloseAutoFocus={focusTrigger}
      />
      <DemoRefsLoadDialog
        open={dialog?.kind === "demo"}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        onCloseAutoFocus={focusTrigger}
      />
      <RefreshScenarioDialog
        scenario={dialog?.kind === "refresh" ? dialog.scenario : undefined}
        refs={known}
        onClose={closeDialog}
        onCloseAutoFocus={focusTrigger}
      />
      <ProposeScenarioDialog
        scenario={dialog?.kind === "propose" ? dialog.scenario : undefined}
        onClose={closeDialog}
        onCreated={(proposal) => {
          closeDialog();
          // A created proposal opens its review page, at its target `main`.
          void navigate({
            to: "/r/$ref/review/proposals/$number",
            params: { ref: proposal.target, number: String(proposal.number) },
            search: { compare: undefined },
          });
        }}
        onCloseAutoFocus={focusTrigger}
      />
    </>
  );
}

function StateLine(props: { readonly children: ReactNode }) {
  return <p className="px-2.5 py-2 text-[13px] text-text-3">{props.children}</p>;
}

/** A group of refs under its 12px label (IST-STAND, SZENARIEN, …). */
function Group(props: {
  readonly label: string;
  readonly first: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <div
        className={cn(
          "px-2.5 pb-1 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]",
          props.first ? "pt-2" : "pt-3",
        )}
      >
        {props.label}
      </div>
      {props.children}
    </div>
  );
}

/** The ref's name and kind, the row's own action: opens the same page at that ref. */
function RefButton(props: {
  readonly label: { readonly name: string; readonly detail: string };
  readonly current: boolean;
  readonly onChoose: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={props.current ? "true" : undefined}
      onClick={props.onChoose}
      className="min-w-0 flex-[1_1_200px] cursor-pointer rounded text-left text-[13px] text-text [overflow-wrap:anywhere]"
    >
      <b className="font-semibold">{props.label.name}</b>{" "}
      <span className="text-text-3">· {props.label.detail}</span>
    </button>
  );
}

function CurrentCheck() {
  return (
    <span className="inline-flex text-accent">
      <CheckIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
    </span>
  );
}

/**
 * A snapshot row (ScenarioRefs design): name and "Stand", date and author (12px `text-muted`), the
 * note (13px `text-3`), then "Szenario daraus anlegen" (Experts and admins) and "Vergleichen". A
 * tag the app did not take has no date, author or note.
 */
function SnapshotRow(props: {
  readonly info: RefInfo;
  readonly label: { readonly name: string; readonly detail: string };
  readonly current: boolean;
  readonly manage: boolean;
  readonly onChoose: () => void;
  readonly onCreateScenario: () => void;
  readonly onCompare: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tag = props.info.snapshot;
  const note = tag?.note ?? null;
  return (
    <div
      data-ref={props.info.name}
      className={cn(
        "flex flex-col gap-1.5 rounded-lg px-2.5 py-2",
        props.current ? "bg-accent-tint" : "hover:bg-surface-subtle",
      )}
    >
      <div className="flex items-center gap-2">
        <RefButton label={props.label} current={props.current} onChoose={props.onChoose} />
        {props.current && <CurrentCheck />}
      </div>
      {tag !== undefined && (
        <span className="text-text-muted text-xs leading-[18px]">
          {t("scenarios.switcher.takenBy", {
            date: snapshotDate(snapshotTakenAt(props.info), i18n.language),
            author: tag.createdBy,
          })}
        </span>
      )}
      {note !== null && note !== "" && (
        <span className="whitespace-pre-line text-[13px] text-text-3 leading-[19px]">{note}</span>
      )}
      <div className="flex flex-wrap gap-2">
        {props.manage && (
          <Button className={ROW_BUTTON} onClick={props.onCreateScenario}>
            {t("scenarios.switcher.fromSnapshot")}
          </Button>
        )}
        <Button className={ROW_BUTTON} onClick={props.onCompare}>
          {t("scenarios.switcher.compare")}
        </Button>
      </div>
    </div>
  );
}
