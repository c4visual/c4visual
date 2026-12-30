import { createHash } from "node:crypto";
import {
  type ReaderReport,
  refKind,
  type UnconfirmedPlace,
  WAITING_KINDS,
  type WaitingCountResponse,
  type WaitingEntry,
  type WaitingKind,
  type WaitingResponse,
  type WaitingScope,
} from "@c4visual/api-contract";
import { compareStrings, type ElementKey, type OrgKey } from "@c4visual/model";
import {
  type DepartmentKeyUsers,
  departmentKeyUsers,
  hasOtherKeyUser,
} from "../auth/department-keyusers.ts";
import type { AuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { wordOf } from "../documents/confirmations.ts";
import { ApiProblem } from "../errors.ts";
import type { HomelessSource, KnowledgeAnchors, KnowledgePlaces } from "../knowledge/anchors.ts";
import type { SourceToUpdate } from "../knowledge/updates.ts";
import type { ModelService } from "../model/model-service.ts";
import { approverOf } from "../proposals/approval-answers.ts";
import type { OpenForApproval, ProposalService } from "../proposals/proposal-service.ts";
import type {
  ReaderReportService,
  WaitingReport,
  WaitingReports,
} from "../reader-reports/service.ts";
import {
  TEXTS_WAIT_MS,
  type Version,
  type VersionTexts,
  type WaitingText,
} from "./version-texts.ts";

// „Zu erledigen“ (#573): what waits for a department or for the Experts, in one list for Mein Bereich, the tab at „Prüfung“, the number at
// the sidebar and the weekly mail. It decides nothing: who approves says `proposals/approval-answers.ts`, how a text stands
// `documents/standing.ts`, who answers for a report `reader-reports/owner.ts`. It reads what those keep and compiles nothing.

export interface WaitingServiceDeps {
  readonly db: Database;
  readonly models: Pick<ModelService, "listBranchHeads">;
  readonly proposals: Pick<ProposalService, "openForApproval">;
  readonly reports: Pick<ReaderReportService, "waiting">;
  readonly texts: VersionTexts;
  /** The knowledge sources without a system (#660). */
  readonly knowledge: Pick<KnowledgeAnchors, "look" | "still">;
  /** Whether an admin left „Wissen zu Systemen“ on (ADR-0055): off, no entry about a source waits for anybody. */
  readonly showsKnowledge: () => Promise<boolean>;
  /** The knowledge sources somebody has to update or decide on (#663). */
  readonly updates: () => Promise<readonly SourceToUpdate[]>;
  readonly log: { error(object: object, message: string): void };
}

/** Who asks: their rights decide which lists they get and which button they see. */
export type WaitingPerson = Pick<AuthContext, "role" | "departments" | "via">;

/** Everything that may wait for somebody, in every open version. */
interface Snapshot {
  readonly versions: readonly Version[];
  readonly proposals: readonly OpenForApproval[];
  /** `current`: as they are now, not as last looked up. */
  readonly reports: {
    readonly open: readonly WaitingReport[];
    readonly current: boolean;
    /** The versions and proposals (refs) whose reports may be missing: they could not be placed. `all`: none could be read at all. */
    readonly unread: readonly string[] | "all";
  };
  readonly texts: Awaited<ReturnType<VersionTexts["read"]>>;
  /** `current`: not still being looked up. */
  readonly homeless: {
    readonly open: readonly HomelessSource[];
    readonly versions: KnowledgePlaces["versions"];
    readonly current: boolean;
  };
  readonly updates: readonly SourceToUpdate[];
  /** The departments (ids) with a KeyUser, and who that is. */
  readonly staffed: DepartmentKeyUsers;
}

/** An entry with what tells it from others, so that the weekly mail knows a new one. */
interface Found {
  readonly entry: WaitingEntry;
  readonly ids: readonly string[];
}

/** What waits for one person in every version, for the weekly mail. */
export interface WaitingForPerson {
  readonly counts: ReadonlyMap<WaitingKind, number>;
  /** Short hashes, sorted: they name nothing. */
  readonly ids: readonly string[];
  /** The version the mail opens, and whether its list is the one of the Experts. */
  readonly open: { readonly ref: string; readonly experts: boolean } | undefined;
  readonly complete: boolean;
  /** A version could not be read, or not all of it: more may wait in it. */
  readonly partial: boolean;
}

/** Nothing to look up, so the list is complete without it. */
const NO_SOURCES: Snapshot["homeless"] = { open: [], versions: new Map(), current: true };

/** After this many failures in a row nobody waits for the reports any more: the list has those last known. */
const REPORT_FAILURES = 3;

export class WaitingService {
  private readonly deps: WaitingServiceDeps;
  /** How often in a row the reports could not be read. */
  private reportFailures = 0;
  /** A look at the reports that outlived its request: the next ones do not start another beside it. */
  private lateReports: Promise<unknown> | undefined;
  /** The reports as last looked up: a slow moment must not make entries come and go. */
  private lastReports: WaitingReports = { reports: [], unread: [] };

  /** Where the systems of the sources are, as last looked up, and a look that outlived its request. */
  private lastPlaces: KnowledgePlaces = { homeless: [], versions: new Map() };
  private latePlaces: Promise<unknown> | undefined;

  constructor(deps: WaitingServiceDeps) {
    this.deps = deps;
  }

  /** As last known while a version is read for the first time, or cannot be read: a list must not wait for that, nor say that a system is gone. */
  private async homeless(): Promise<Snapshot["homeless"]> {
    this.latePlaces ??= this.deps.knowledge
      .look()
      .then(
        (found) => {
          this.lastPlaces = found;
        },
        (error: unknown) => {
          this.deps.log.error({ err: error }, "knowledge sources without a system not looked up");
        },
      )
      .finally(() => {
        this.latePlaces = undefined;
      });
    const looking = this.latePlaces.then(() => true);
    const current = (await within(looking, TEXTS_WAIT_MS)) === true;
    const { homeless, versions } = this.lastPlaces;
    return { open: await this.deps.knowledge.still(homeless), versions, current };
  }

  /** @throws ApiProblem `ref_not_found`; `forbidden` for a list the person has no part in */
  async list(ref: string, scope: WaitingScope, person: WaitingPerson): Promise<WaitingResponse> {
    requireScope(scope, person);
    const all = await this.read(ref);
    const open = all.versions.find((version) => version.ref === ref);
    if (open === undefined) throw new ApiProblem("ref_not_found", `No version ${ref}`);
    const texts = (all.texts.get(ref)?.texts ?? []).filter(({ department }) =>
      isIn(scope, department, all.staffed),
    );
    const unconfirmed = texts.filter((text) => kindOf(text, all.staffed) === "unconfirmed");
    return {
      commit: open.head,
      entries: foundIn(all, ref, scope, person).map(({ entry }) => entry),
      unconfirmed: {
        count: unconfirmed.length,
        changed: unconfirmed.filter(({ changed }) => changed).length,
        places: placesOf(unconfirmed),
      },
      elsewhere: all.versions.flatMap((version) => {
        if (version.ref === ref) return [];
        const there = foundIn(all, version.ref, scope, person).map(({ entry }) => entry);
        const count = (...kinds: WaitingKind[]) =>
          there.filter(({ kind }) => kinds.includes(kind)).length;
        const line = {
          ref: version.ref,
          proposals: count("approval", "question"),
          reports: count("report"),
          changed: (all.texts.get(version.ref)?.texts ?? []).filter(
            ({ department, changed }) => changed && isIn(scope, department, all.staffed),
          ).length,
        };
        return line.proposals + line.reports + line.changed === 0 ? [] : [line];
      }),
      unread: unreadIn(all),
      complete: isComplete(all) && (scope !== "experts" || all.homeless.current),
    };
  }

  /** The number at „Mein Bereich“: the entries of every department the person is a KeyUser of. */
  async count(ref: string, person: WaitingPerson): Promise<WaitingCountResponse> {
    if (person.departments.length === 0) return { count: 0, departments: [], complete: true };
    const all = await this.read(ref);
    if (!all.versions.some((version) => version.ref === ref)) {
      throw new ApiProblem("ref_not_found", `No version ${ref}`);
    }
    const departments = person.departments
      .map((id) => {
        const department = `org:${id}` as OrgKey;
        return { department, count: foundIn(all, ref, department, person).length };
      })
      .filter(({ count }) => count > 0);
    return {
      count: departments.reduce((sum, { count }) => sum + count, 0),
      departments,
      complete: isComplete(all),
    };
  }

  /** Everything that waits, for several people after each other: the weekly mail asks for all of them at once. */
  async everything(): Promise<(person: WaitingPerson) => WaitingForPerson> {
    const all = await this.read(undefined);
    return (person) => forPerson(all, person);
  }

  /** The open reports, as last known while they are being looked up: a version that is compiled for the first time holds up nobody. */
  private async openReports(): Promise<Snapshot["reports"]> {
    const last = (current: boolean): Snapshot["reports"] => ({
      open: this.lastReports.reports,
      current,
      unread: this.reportFailures >= REPORT_FAILURES ? "all" : this.lastReports.unread,
    });
    if (this.lateReports !== undefined) return last(false);
    const looking = this.deps.reports.waiting().then(
      (found) => {
        this.reportFailures = 0;
        this.lastReports = found;
        return true;
      },
      (error: unknown) => {
        // One version that cannot be read must not cost every department its list, nor keep it waiting for ever.
        this.deps.log.error({ err: error }, "open reader reports not looked up");
        this.reportFailures += 1;
        return this.reportFailures >= REPORT_FAILURES;
      },
    );
    let isDone = false;
    const late = looking.finally(() => {
      isDone = true;
      if (this.lateReports === late) this.lateReports = undefined;
    });
    const current = (await within(late, TEXTS_WAIT_MS)) === true;
    if (!isDone) this.lateReports = late;
    return last(current);
  }

  private async read(open: string | undefined): Promise<Snapshot> {
    const { db, models, proposals, texts } = this.deps;
    const heads = await models.listBranchHeads();
    const versions = heads
      .filter(({ ref }) => refKind(ref) === "main" || refKind(ref) === "scenario")
      .sort(
        (a, b) =>
          Number(b.ref === "main") - Number(a.ref === "main") || compareStrings(a.ref, b.ref),
      );
    const showsKnowledge = await this.deps.showsKnowledge();
    const [waiting, reported, standing, staffed, homeless, updates] = await Promise.all([
      proposals.openForApproval(),
      this.openReports(),
      texts.read(versions, open),
      departmentKeyUsers(db),
      showsKnowledge ? this.homeless() : NO_SOURCES,
      showsKnowledge ? this.deps.updates() : [],
    ]);
    return {
      ...{ versions, proposals: waiting, reports: reported, texts: standing, staffed },
      ...{ homeless, updates },
    };
  }
}

/** The answer of `work`, or `undefined` when it takes longer: it goes on, and what it learned is kept. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

function requireScope(scope: WaitingScope, { role, departments }: WaitingPerson): void {
  if (role !== null && hasRole(role, "expert")) return;
  if (scope !== "experts" && departments.includes(idOf(scope))) return;
  throw new ApiProblem("forbidden", "This list is for the department's KeyUsers and for Experts", {
    reason: scope === "experts" ? "role" : "department",
  });
}

const idOf = (key: string) => key.slice("org:".length);
const keyOf = (id: string | null | undefined) =>
  id === null || id === undefined ? null : (`org:${id}` as OrgKey);

/** Whether something of `department` (none: of the catalog) belongs into the list: the Experts stand in where nobody is there. */
function isIn(
  scope: WaitingScope,
  department: string | null | undefined,
  staffed: Pick<DepartmentKeyUsers, "has">,
): boolean {
  if (scope === "experts") return department == null || !staffed.has(department);
  return department === idOf(scope);
}

/**
 * What a text asks for. In a department with a KeyUser a text taken over together with a change of its step is worth a look; every
 * other one taken over is only counted. Without a KeyUser an Expert's word is the best there is.
 */
function kindOf(
  { department, state, changed, revised, confirmed }: WaitingText,
  staffed: Pick<DepartmentKeyUsers, "has">,
): "changed" | "revised" | "unconfirmed" | undefined {
  if (state === "approved") return changed ? "changed" : undefined;
  if (department !== undefined && !staffed.has(department)) {
    if (!confirmed) return "unconfirmed";
    return changed ? "changed" : undefined;
  }
  return revised ? "revised" : "unconfirmed";
}

/** The texts by where „Anleitungen“ lists them, the largest first. */
function placesOf(texts: readonly WaitingText[]): UnconfirmedPlace[] {
  const places = new Map<string, UnconfirmedPlace>();
  for (const { department, list, changed } of texts) {
    const key = `${department ?? ""} ${list}`;
    const place = places.get(key) ?? { department: keyOf(department), list, count: 0, changed: 0 };
    places.set(key, {
      ...place,
      count: place.count + 1,
      changed: place.changed + (changed ? 1 : 0),
    });
  }
  return [...places.entries()]
    .sort(([a, one], [b, other]) => other.count - one.count || compareStrings(a, b))
    .map(([, place]) => place);
}

/** Why only Experts decide on a proposal that is still about documents alone. */
const EXPERTS_DOCUMENTS: ReadonlySet<string> = new Set(["catalog", "departments", "conflict"]);

/** The list of `scope` in the version `ref`, in its order. */
function foundIn(
  all: Snapshot,
  ref: string,
  scope: WaitingScope,
  person: WaitingPerson,
): readonly Found[] {
  const found = [
    ...proposalsIn(all, ref, scope),
    ...reportsIn(all, ref, scope),
    ...textsIn(all, ref, scope, person),
    ...(scope === "experts" ? [...homelessIn(all), ...updatesIn(all, ref)] : []),
  ];
  return found.sort(
    (a, b) => WAITING_KINDS.indexOf(a.entry.kind) - WAITING_KINDS.indexOf(b.entry.kind),
  );
}

/** They belong to no version, so each version shows them. */
const homelessIn = ({ homeless }: Snapshot): Found[] =>
  homeless.open.map(({ id, name, element, kind }) => ({
    entry: {
      kind: "knowledge",
      ref: null,
      department: null,
      source: id,
      name,
      element: element as ElementKey,
      sourceKind: kind,
    },
    ids: [],
  }));

/** One entry for each source: without a system it has to be moved or deleted first. */
const updatesIn = ({ updates, homeless }: Snapshot, ref: string): Found[] =>
  updates
    .filter((source) => !homeless.open.some(({ id }) => id === source.id))
    .map(({ id, name, element, why, since }) => {
      const versions = homeless.versions.get(element) ?? [];
      const version = versions.includes(ref) ? ref : (versions[0] ?? null);
      return {
        entry: {
          kind: "update",
          ...{ ref: null, department: null, source: id, name, element, version, why },
          since: since.toISOString(),
        },
        ids: [],
      };
    });

function proposalsIn(all: Snapshot, ref: string, scope: WaitingScope): Found[] {
  return all.proposals.flatMap(({ row, author, answer, aboutDocuments, question }): Found[] => {
    if (row.targetRef !== ref || answer === undefined) return [];
    const approver = approverOf(answer);
    // The only KeyUser of a department may approve their own text, but the Experts are asked for a second look, as in the mails.
    const byDepartment =
      approver !== undefined && hasOtherKeyUser(all.staffed, approver.department, row.createdBy);
    const forExperts =
      approver === undefined
        ? aboutDocuments && "expertsOnly" in answer && EXPERTS_DOCUMENTS.has(answer.expertsOnly)
        : approver.conflict || !byDepartment;
    const mine =
      scope === "experts"
        ? forExperts
        : approver !== undefined && isIn(scope, approver.department, all.staffed);
    if (!mine) return [];
    const about = {
      ref,
      department: keyOf(approver?.department),
      proposal: row.number,
      title: row.title,
      author: author.displayName,
    };
    if (row.reviewState === "changes_requested") {
      const asked =
        question === undefined ? null : { by: question.by.displayName, at: question.at };
      return [
        {
          entry: { kind: "question", ...about, asked },
          ids: [`question ${row.number} ${asked?.at ?? ""}`],
        },
      ];
    }
    return [
      {
        entry: {
          kind: "approval",
          ...about,
          updatedAt: row.updatedAt.toISOString(),
          conflict: "expertsOnly" in answer && answer.expertsOnly === "conflict",
          byDepartment,
        },
        ids: [`approval ${row.number}`],
      },
    ];
  });
}

/** The reports of one place are one entry. What was said about an open proposal stands in the list of the version it is for. */
function reportsIn(all: Snapshot, ref: string, scope: WaitingScope): Found[] {
  const targets = new Map(all.proposals.map(({ row }) => [row.ref, row.targetRef]));
  const places = new Map<string, WaitingReport[]>();
  for (const one of all.reports.open) {
    const { report, owner } = one;
    if ((targets.get(report.ref) ?? report.ref) !== ref) continue;
    if (!isIn(scope, owner === null ? null : idOf(owner), all.staffed)) continue;
    const place = `${report.ref} ${report.element} ${report.step ?? ""}`;
    places.set(place, [...(places.get(place) ?? []), one]);
  }
  return [...places.entries()]
    .map(([place, reports]) => {
      const [first] = reports as [WaitingReport, ...WaitingReport[]];
      const report: ReaderReport = first.report;
      const days = reports.map((one) => one.report.day).sort(compareStrings);
      const entry: WaitingEntry = {
        kind: "report",
        ref,
        department: first.owner,
        at: report.ref,
        element: report.element,
        ...(report.step === undefined ? {} : { step: report.step }),
        name: report.name,
        stepName: report.stepName,
        count: reports.length,
        latest: days.at(-1) ?? report.day,
        gone: report.gone,
      };
      return { place, entry, ids: reports.map((one) => `report ${one.report.id}`) };
    })
    .sort(
      (a, b) => compareStrings(b.entry.latest, a.entry.latest) || compareStrings(a.place, b.place),
    )
    .map(({ entry, ids }) => ({ entry, ids }));
}

function textsIn(all: Snapshot, ref: string, scope: WaitingScope, person: WaitingPerson): Found[] {
  return (all.texts.get(ref)?.texts ?? [])
    .filter(({ department }) => isIn(scope, department, all.staffed))
    .flatMap((text): Found[] => {
      const kind = kindOf(text, all.staffed);
      if (kind !== "changed" && kind !== "revised") return [];
      const about = {
        ref,
        department: keyOf(text.department),
        document: text.document,
        name: text.name,
        person: text.person,
        since: (text.since ?? new Date(0)).toISOString(),
      };
      // Without the version: a new scenario brings the same texts along, and nothing was added by that.
      const ids = [`${kind} ${text.document} ${text.word}`];
      if (kind === "changed") return [{ entry: { kind, ...about }, ids }];
      const owner = keyOf(text.department) ?? undefined;
      const says = wordOf(person, { department: owner }, false);
      // Its step changed once more since: that is for the page to show, and nobody confirms what they were not told.
      const confirm = text.changed ? null : ((says && text.confirm) ?? null);
      return [{ entry: { kind, ...about, changed: text.changed, confirm }, ids }];
    })
    .sort((a, b) => compareStrings(nameOf(a), nameOf(b)));
}

const nameOf = ({ entry }: Found) => ("document" in entry ? `${entry.name} ${entry.document}` : "");

/** Whether every answer is for the versions as they are now. */
function isComplete({ proposals, reports, texts }: Snapshot): boolean {
  return (
    reports.current &&
    proposals.every(({ current }) => current) &&
    [...texts.values()].every(({ current }) => current)
  );
}

/** The versions in which something may wait that nobody could read: texts of theirs, or reports, also those about a proposal to them. */
function unreadIn({ versions, texts, reports, proposals }: Snapshot): string[] {
  const targets = new Map(proposals.map(({ row }) => [row.ref, row.targetRef]));
  const ofReports =
    reports.unread === "all"
      ? undefined
      : new Set(reports.unread.map((ref) => targets.get(ref) ?? ref));
  return versions
    .map(({ ref }) => ref)
    .filter((ref) => texts.get(ref)?.leftOut === true || (ofReports?.has(ref) ?? true));
}

function forPerson(all: Snapshot, person: WaitingPerson): WaitingForPerson {
  const scopes: WaitingScope[] = person.departments.map((id) => `org:${id}` as OrgKey);
  if (person.role !== null && hasRole(person.role, "expert")) scopes.push("experts");
  const counts = new Map<WaitingKind, number>();
  const ids = new Map<string, true>();
  let open: WaitingForPerson["open"];
  for (const { ref } of all.versions) {
    for (const scope of scopes) {
      for (const { entry, ids: mine } of foundIn(all, ref, scope, person)) {
        // Belongs to no version, and can wait: not in the mail (#660).
        if (entry.kind === "knowledge") continue;
        // A conflict stands in the list of the department and in the one of the Experts.
        const first = mine.filter((id) => !ids.has(id));
        if (first.length === 0) continue;
        for (const id of first) ids.set(id, true);
        counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
        open ??= { ref, experts: scope === "experts" };
      }
    }
  }
  return {
    counts,
    ids: [...ids.keys()].map(shortHash).sort(compareStrings),
    open,
    complete: isComplete(all),
    partial: unreadIn(all).length > 0,
  };
}

const shortHash = (id: string) => createHash("sha256").update(id).digest("base64url").slice(0, 16);
