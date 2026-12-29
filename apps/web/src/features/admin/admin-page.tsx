import { ROUTES, roleAllows } from "@c4visual/api-contract";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLastRef } from "../../components/shell/last-ref";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { sessionQuery, useSession } from "../../lib/api";

/**
 * The Administration tabs, in the order of the design (docs/design/README.md, "Access and
 * administration"): links in the `Segmented` look, the open one with `aria-current="page"`.
 */
export const ADMIN_TABS = [
  { to: "/admin/role-mappings", label: "admin.tabs.roleMappings" },
  { to: "/admin/role-assignments", label: "admin.tabs.roleAssignments" },
  { to: "/admin/local-accounts", label: "admin.tabs.localAccounts" },
  { to: "/admin/people", label: "admin.tabs.people" },
  { to: "/admin/audit", label: "admin.tabs.audit" },
  { to: "/admin/api-tokens", label: "admin.tabs.apiTokens" },
  { to: "/admin/areas", label: "admin.tabs.areas" },
  { to: "/admin/ai-settings", label: "admin.tabs.aiSettings" },
  { to: "/admin/mirror", label: "admin.tabs.mirror" },
  { to: "/admin/mail", label: "admin.tabs.mail" },
  { to: "/admin/colours", label: "admin.tabs.colours" },
  { to: "/admin/work-instructions", label: "admin.tabs.workInstructions" },
  { to: "/admin/pictures", label: "admin.tabs.pictures" },
  { to: "/admin/reader-reports", label: "admin.tabs.readerReports" },
  { to: "/admin/knowledge-container", label: "admin.tabs.knowledge" },
] as const satisfies readonly { readonly to: string; readonly label: string }[];

/**
 * Whether the session may use the Administration pages: the role of their routes (`admin`). The
 * server refuses the routes anyway (ADR-0008); this only decides what the page shows.
 */
export function useIsAdmin(): boolean {
  const { data: session } = useSession();
  return roleAllows(ROUTES.listRoleMappings.role, session?.role);
}

/**
 * A 403 on a page's list means the role was dropped meanwhile: the session reloads, so the
 * "Nur für Administratoren." note names the new one.
 */
export function useReloadSessionWhenForbidden(forbidden: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (forbidden) void queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
  }, [forbidden, queryClient]);
}

/**
 * One Administration page: eyebrow "Administration", the h1, the subtitle and the primary action,
 * then the tabs and the page's panels. A non-admin (or an admin whose role was just dropped:
 * `forbidden`) gets the header with the neutral "Nur für Administratoren." note instead, without
 * the action, the tabs and the panels.
 */
export function AdminPage(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly action?: ReactNode;
  /** A route of the page answered 403. */
  readonly forbidden?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const allowed = useIsAdmin() && props.forbidden !== true;
  return (
    <>
      <PageHeader
        eyebrow={t("admin.eyebrow")}
        title={props.title}
        subtitle={props.subtitle}
        actions={allowed ? props.action : undefined}
      />
      {allowed ? (
        <>
          <AdminTabs />
          {props.children}
        </>
      ) : (
        <AdminOnlyNote />
      )}
    </>
  );
}

const TAB =
  "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px] text-text-2 no-underline hover:text-text aria-[current=page]:bg-surface-active aria-[current=page]:font-semibold aria-[current=page]:text-text aria-[current=page]:shadow-[0_1px_2px_var(--c4v-shadow)]";

/** "Rollen-Zuordnung | Direkte Rollen | Lokale Konten | Personen | …" in the `Segmented` look, as links. */
function AdminTabs() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("admin.tabs.label")}>
      <ul className="m-0 inline-flex min-w-0 list-none flex-wrap gap-0.5 rounded-xl bg-track p-[3px]">
        {ADMIN_TABS.map((tab) => (
          <li key={tab.to}>
            <Link to={tab.to} className={TAB}>
              {t(tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * "Nur für Administratoren. Ihre Rolle: Experte." under the page header (the editor's read-only
 * note: `surface-subtle`, 1px `border`, `text-2`), with "Zur Landschaft" at the shell's ref.
 */
function AdminOnlyNote() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const ref = useLastRef();
  const role = session?.role;
  return (
    <AdminNote
      role="status"
      action={
        <Button asChild>
          <Link to="/r/$ref/landscape" params={{ ref }}>
            {t("admin.adminOnly.toLandscape")}
          </Link>
        </Button>
      }
    >
      <Trans
        i18nKey="admin.adminOnly.note"
        values={{ role: role === null || role === undefined ? "–" : t(`role.${role}`) }}
        components={{ b: <b className="text-text" /> }}
      />
    </AdminNote>
  );
}

/**
 * A neutral note under the page header (the editor's read-only note: `surface-subtle`, 1px
 * `border`, `text-2`), with an optional action on the right.
 */
export function AdminNote(props: {
  readonly role?: "status" | "note";
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      role={props.role}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      <span className="flex-[1_1_360px]">{props.children}</span>
      {props.action}
    </div>
  );
}
