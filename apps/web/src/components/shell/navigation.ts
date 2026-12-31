import type { Area, Audience } from "@c4visual/api-contract";
import {
  BookOpenIcon,
  ClipboardCheckIcon,
  CodeIcon,
  DatabaseIcon,
  FileCodeIcon,
  FileWarningIcon,
  FolderSyncIcon,
  GaugeIcon,
  HistoryIcon,
  HouseIcon,
  ImageIcon,
  KeyRoundIcon,
  LayersIcon,
  LayoutGridIcon,
  LibraryIcon,
  LifeBuoyIcon,
  ListChecksIcon,
  type LucideIcon,
  MailIcon,
  MessageCircleWarningIcon,
  NetworkIcon,
  PaletteIcon,
  ShieldIcon,
  SparklesIcon,
  Table2Icon,
  ToggleRightIcon,
  UserCogIcon,
  UserPlusIcon,
  UserSearchIcon,
  WorkflowIcon,
} from "lucide-react";
import type { Areas } from "../../lib/areas";

/**
 * The sidebar entries of the approved designs (docs/design/README.md), in sidebar and
 * command-palette order: the four first-release views (docs/product/views.md) plus "Mein Bereich"
 * (the KeyUser design), "Kennzahlen" and "Architektur" (the Expert design's catalog
 * and the element pages).
 * `section` is the route-id prefix that marks the entry active (a process, a master-data object,
 * an element). `area`: the entry goes when an admin switched that area off (ADR-0055).
 */
export const VIEWS = [
  {
    id: "landscape",
    to: "/r/$ref/landscape",
    section: "/r/$ref/landscape",
    label: "nav.landscape",
    title: "shell.pages.landscape",
    hint: "shell.palette.viewHints.landscape",
    icon: LayersIcon,
  },
  {
    id: "myArea",
    to: "/r/$ref/my-area",
    section: "/r/$ref/my-area",
    label: "nav.myArea",
    title: "shell.pages.myArea",
    hint: "shell.palette.viewHints.myArea",
    icon: HouseIcon,
  },
  {
    id: "processes",
    to: "/r/$ref/process",
    section: "/r/$ref/process/",
    label: "nav.processes",
    title: "shell.pages.processJourney",
    hint: "shell.palette.viewHints.processes",
    icon: WorkflowIcon,
  },
  {
    // The documents people work with (#560); a document's own page belongs here as well.
    id: "instructions",
    to: "/r/$ref/instructions",
    section: "/r/$ref/instructions",
    label: "nav.instructions",
    title: "documents.list.title",
    hint: "shell.palette.viewHints.instructions",
    icon: BookOpenIcon,
  },
  {
    id: "masterData",
    to: "/r/$ref/masterdata/data-ownership",
    section: "/r/$ref/masterdata/",
    label: "nav.masterData",
    title: "shell.pages.masterDataMatrix",
    hint: "shell.palette.viewHints.masterData",
    icon: DatabaseIcon,
  },
  {
    // After Stammdaten, the KPI catalogue and its tab "Berichte".
    id: "kpis",
    to: "/r/$ref/kpis",
    section: "/r/$ref/kpis",
    label: "nav.kpis",
    title: "explore.kpis.measures.title",
    hint: "shell.palette.viewHints.kpis",
    icon: GaugeIcon,
    area: "kpis",
  },
  {
    id: "capabilities",
    to: "/r/$ref/capabilities",
    section: "/r/$ref/capabilities",
    label: "nav.capabilities",
    title: "shell.pages.capabilities",
    hint: "shell.palette.viewHints.capabilities",
    icon: LayoutGridIcon,
    area: "capabilities",
  },
  {
    id: "architecture",
    to: "/r/$ref/e",
    section: "/r/$ref/e/",
    label: "nav.architecture",
    title: "shell.pages.catalog",
    hint: "shell.palette.viewHints.architecture",
    icon: CodeIcon,
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly section: string;
  readonly label: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly area?: Area;
}[];

export type ViewEntry = (typeof VIEWS)[number];

/** The id of "Architektur", the entry the palette lists the two tables after. */
export const ARCHITECTURE_ENTRY_ID = "architecture" satisfies ViewEntry["id"];

/**
 * The tables of "Architektur": tabs of that page, so the sidebar has no entry for them,
 * but the command palette lists them after the Architektur entry, each only in its `audiences`
 * („Datenquellen“, in Expert mode: physical names) and, with `roles`, only for those roles, as
 * the tab shows them („Kommentare“, Experts and admins in every mode, #425).
 */
export const ARCHITECTURE_TABLES = [
  {
    id: "interfaces",
    to: "/r/$ref/e/interfaces",
    title: "explore.interfaces.title",
    hint: "shell.palette.viewHints.interfaces",
    icon: Table2Icon,
    audiences: ["management", "keyuser", "expert"],
  },
  {
    id: "dataSources",
    to: "/r/$ref/e/data-sources",
    title: "explore.dataSources.title",
    hint: "shell.palette.viewHints.dataSources",
    icon: Table2Icon,
    audiences: ["expert"],
  },
  {
    id: "processMatrix",
    to: "/r/$ref/e/process-matrix",
    title: "explore.processMatrix.title",
    hint: "shell.palette.viewHints.processMatrix",
    icon: Table2Icon,
    audiences: ["management", "keyuser", "expert"],
  },
  {
    // ADR-0044: the comments on the processes, the analysis of the reviews for Experts and admins.
    id: "processComments",
    to: "/r/$ref/e/comments",
    title: "explore.comments.page.title",
    hint: "shell.palette.viewHints.processComments",
    icon: Table2Icon,
    audiences: ["management", "keyuser", "expert"],
    roles: ["expert", "admin"],
    area: "processComments",
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly audiences: readonly Audience[];
  /** Only for these roles (the page admits by role); absent: every role. */
  readonly roles?: readonly string[];
  readonly area?: Area;
}[];

/** The id of "Mein Bereich", the entry with the number of what waits for the viewer's departments (#573). */
export const MY_AREA_ENTRY_ID = "myArea" satisfies ViewEntry["id"];

/** The id of "Stammdaten", the entry the palette lists its tab "Bewegungsdaten" after. */
export const MASTER_DATA_ENTRY_ID = "masterData" satisfies ViewEntry["id"];

/**
 * The tabs of "Stammdaten" after its first (Datenhoheit, the entry itself): the sidebar has no
 * entry for them, the command palette lists them after the Stammdaten entry, each only in its
 * `audiences` (Bewegungsdaten and Datenmodell, in KeyUser and Expert mode).
 */
export const MASTER_DATA_TABS = [
  {
    id: "transactions",
    to: "/r/$ref/masterdata/transaction-data",
    title: "explore.transactions.title",
    hint: "shell.palette.viewHints.transactions",
    icon: Table2Icon,
    audiences: ["keyuser", "expert"],
  },
  {
    id: "dataModel",
    to: "/r/$ref/masterdata/data-model",
    title: "explore.dataModel.title",
    hint: "shell.palette.viewHints.dataModel",
    icon: NetworkIcon,
    audiences: ["keyuser", "expert"],
  },
  {
    // The bus matrix beside the diagram.
    id: "busMatrix",
    to: "/r/$ref/masterdata/data-model",
    search: { view: "busMatrix" },
    title: "explore.dataModel.busMatrix",
    hint: "shell.palette.viewHints.busMatrix",
    icon: Table2Icon,
    audiences: ["keyuser", "expert"],
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly search?: { readonly view: "busMatrix" };
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly audiences: readonly Audience[];
}[];

/** The id of "Kennzahlen", the entry the palette lists its tab "Berichte" after. */
export const KPIS_ENTRY_ID = "kpis" satisfies ViewEntry["id"];

/**
 * The tabs of "Kennzahlen" after its first (the catalogue, the entry itself): the
 * sidebar has no entry for them, but the command palette lists them after the Kennzahlen entry.
 */
export const KPI_TABS = [
  {
    id: "reports",
    to: "/r/$ref/kpis/reports",
    title: "explore.kpis.reports.title",
    hint: "shell.palette.viewHints.reports",
    icon: Table2Icon,
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
}[];

/**
 * The Expert DSL editor (`features/editor`, Editor designs): after Architektur, in Expert mode only
 * (`audience`). Every role may open it there; it is read-only except for experts and admins.
 */
export const EDITOR_PAGES = [
  {
    id: "editor",
    to: "/r/$ref/editor",
    section: "/r/$ref/editor",
    label: "editor.nav",
    title: "editor.palette.open",
    hint: "editor.palette.hint",
    icon: FileCodeIcon,
    audience: "expert",
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly section: string;
  readonly label: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly audience: Audience;
}[];

/**
 * Pages after the views: the diagnostics list of the ref (`features/diagnostics`), then
 * "Prüfung" (`features/proposals`, the Review design), last, for every role.
 */
export const REVIEW_PAGES = [
  {
    id: "diagnostics",
    to: "/r/$ref/diagnostics",
    section: "/r/$ref/diagnostics",
    label: "review.nav",
    title: "review.diagnostics.title",
    hint: "review.palette.diagnosticsHint",
    icon: ListChecksIcon,
  },
  {
    id: "review",
    to: "/r/$ref/review",
    section: "/r/$ref/review",
    label: "proposals.nav",
    title: "proposals.page.title",
    hint: "proposals.palette.hint",
    icon: ClipboardCheckIcon,
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly section: string;
  readonly label: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
}[];

/** The id of "Diagnosen", the entry the palette lists the diagnostic search aliases after. */
export const DIAGNOSTICS_ENTRY_ID = REVIEW_PAGES[0].id;

/** The id of "Prüfung", the entry with the count badge of the viewer's proposal activity. */
export const REVIEW_ENTRY_ID = REVIEW_PAGES[1].id;

/** Sidebar and command-palette pages in order: the views, the editor, then the review pages. */
export const NAV_ENTRIES = [...VIEWS, ...EDITOR_PAGES, ...REVIEW_PAGES] as const;

export type NavEntry = (typeof NAV_ENTRIES)[number];

/** The entries shown in an audience mode: an entry with an `audience` only in that mode, one with an `area` only while that is on. */
export function navEntriesFor(audience: Audience, areas: Areas): NavEntry[] {
  return NAV_ENTRIES.filter(
    (entry) =>
      (!("audience" in entry) || entry.audience === audience) &&
      (!("area" in entry) || areas.isOn(entry.area)),
  );
}

/** The page of a document: below Architektur by its address, below „Anleitungen“ for its readers. */
export const DOCUMENT_SECTION = "/r/$ref/e/documents/";

/** Whether a sidebar entry is the one of the page shown, by the matched routes. */
export function isActiveEntry(entry: NavEntry, routeIds: readonly string[]): boolean {
  return routeIds.some((id) =>
    id.startsWith(DOCUMENT_SECTION) ? entry.id === "instructions" : id.startsWith(entry.section),
  );
}

/** The process editor's route id (ProcessEdit designs); "Prozesse" stays the active entry. */
export const PROCESS_EDIT_SECTION = "/r/$ref/process/$id_/edit";

/**
 * Pages with the 24px page padding of the Editor and ProcessEdit designs. The sidebar's
 * width is the user's setting on every page, these included.
 */
export const EDITOR_PADDING_SECTIONS: readonly string[] = [
  EDITOR_PAGES[0].section,
  PROCESS_EDIT_SECTION,
];

/**
 * The matrix pages that fill the window: the Datenhoheitsmatrix, the Busmatrix and
 * „Prozesse × Systeme“. The page itself never scrolls; its matrix scrolls in the room under the
 * header and the tabs. Route ids, matched exactly: the Stammdaten object view under
 * `/r/$ref/masterdata/$id` scrolls as before.
 */
export const FILL_WINDOW_SECTIONS: readonly string[] = [
  "/r/$ref/masterdata/data-ownership",
  "/r/$ref/masterdata/data-model",
  "/r/$ref/e/process-matrix",
];

/**
 * Whether a matched route fills the window: a route of `FILL_WINDOW_SECTIONS`, the Datenmodell tab
 * only with its Busmatrix (`?view=busMatrix`): its diagram, the default, is a canvas
 * on the scrolling page, as every diagram.
 */
export function fillsWindow(match: {
  readonly routeId: string;
  readonly search: unknown;
}): boolean {
  if (!FILL_WINDOW_SECTIONS.includes(match.routeId)) return false;
  if (match.routeId !== "/r/$ref/masterdata/data-model") return true;
  const search = match.search as { readonly view?: unknown } | undefined;
  return search?.view === "busMatrix";
}

/**
 * Whether a matched route is the editor in full screen (`/r/$ref/editor?full=1`):
 * the shell draws no sidebar and no top bar, and the page fills the window.
 */
export function isFullScreen(match: {
  readonly routeId: string;
  readonly search: unknown;
}): boolean {
  if (match.routeId !== EDITOR_PAGES[0].section) return false;
  const search = match.search as { readonly full?: unknown } | undefined;
  return search?.full === 1;
}

/**
 * The pages of the Administration, in the order of the design (docs/design/README.md, "Access and administration"): its tabs
 * (`tab`) and the command palette (`title`, `hint`) both come from here, so a new page stands in both. Every route
 * below `/admin/` has its entry (test/admin-pages.test.ts). For admins only: the server refuses their routes to others.
 */
export const ADMIN_PAGES = [
  {
    id: "role-mappings",
    to: "/admin/role-mappings",
    tab: "admin.tabs.roleMappings",
    title: "shell.palette.roleMappings",
    hint: "shell.palette.roleMappingsHint",
    icon: ShieldIcon,
  },
  {
    id: "role-assignments",
    to: "/admin/role-assignments",
    tab: "admin.tabs.roleAssignments",
    title: "shell.palette.roleAssignments",
    hint: "shell.palette.roleAssignmentsHint",
    icon: UserCogIcon,
  },
  {
    id: "local-accounts",
    to: "/admin/local-accounts",
    tab: "admin.tabs.localAccounts",
    title: "shell.palette.localAccounts",
    hint: "shell.palette.localAccountsHint",
    icon: UserPlusIcon,
  },
  {
    id: "people",
    to: "/admin/people",
    tab: "admin.tabs.people",
    title: "shell.palette.people",
    hint: "shell.palette.peopleHint",
    icon: UserSearchIcon,
  },
  {
    id: "audit",
    to: "/admin/audit",
    tab: "admin.tabs.audit",
    title: "shell.palette.audit",
    hint: "shell.palette.auditHint",
    icon: HistoryIcon,
  },
  {
    id: "api-tokens",
    to: "/admin/api-tokens",
    tab: "admin.tabs.apiTokens",
    title: "shell.palette.allApiTokens",
    hint: "shell.palette.allApiTokensHint",
    icon: KeyRoundIcon,
  },
  {
    id: "areas",
    to: "/admin/areas",
    tab: "admin.tabs.areas",
    title: "admin.areas.title",
    hint: "admin.areas.subtitle",
    icon: ToggleRightIcon,
  },
  {
    id: "ai-settings",
    to: "/admin/ai-settings",
    tab: "admin.tabs.aiSettings",
    title: "admin.tabs.aiSettings",
    hint: "shell.palette.aiSettingsHint",
    icon: SparklesIcon,
  },
  {
    id: "mirror",
    to: "/admin/mirror",
    tab: "admin.tabs.mirror",
    title: "admin.tabs.mirror",
    hint: "shell.palette.mirrorHint",
    icon: FolderSyncIcon,
  },
  {
    id: "mail",
    to: "/admin/mail",
    tab: "admin.tabs.mail",
    title: "shell.palette.mail",
    hint: "shell.palette.mailHint",
    icon: MailIcon,
  },
  {
    id: "colours",
    to: "/admin/colours",
    tab: "admin.tabs.colours",
    title: "admin.tabs.colours",
    hint: "shell.palette.coloursHint",
    icon: PaletteIcon,
  },
  {
    id: "work-instructions",
    to: "/admin/work-instructions",
    tab: "admin.tabs.workInstructions",
    title: "admin.tabs.workInstructions",
    hint: "admin.workInstructions.title",
    icon: FileWarningIcon,
  },
  {
    id: "pictures",
    to: "/admin/pictures",
    tab: "admin.tabs.pictures",
    title: "admin.tabs.pictures",
    hint: "shell.palette.picturesHint",
    icon: ImageIcon,
  },
  {
    id: "reader-reports",
    to: "/admin/reader-reports",
    tab: "admin.tabs.readerReports",
    title: "admin.tabs.readerReports",
    hint: "admin.readerReports.title",
    icon: MessageCircleWarningIcon,
  },
  {
    id: "knowledge-container",
    to: "/admin/knowledge-container",
    tab: "admin.tabs.knowledge",
    title: "admin.tabs.knowledge",
    hint: "shell.palette.knowledgeHint",
    icon: LibraryIcon,
  },
  {
    id: "support-file",
    to: "/admin/support-file",
    tab: "admin.tabs.supportFile",
    title: "admin.tabs.supportFile",
    hint: "shell.palette.supportFileHint",
    icon: LifeBuoyIcon,
  },
] as const satisfies readonly {
  readonly id: string;
  readonly to: string;
  readonly tab: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
}[];
