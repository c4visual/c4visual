import type { RoleMapping } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { isForbidden, useAuthMethods } from "../../lib/auth";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { compiledQuery } from "../views/compiled";
import { Chip } from "../views/ui/panel";
import { AddMappingDialog } from "./add-mapping-dialog";
import { AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { type OrgTreeNode, orgTree } from "./org-tree";
import { roleMappingsQuery } from "./queries";
import { RemoveMappingDialog } from "./remove-mapping-dialog";
import {
  type DepartmentChoice,
  departmentChoices,
  lookUpDepartment,
  takenDepartmentIds,
} from "./role-mappings";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * `main`'s departments for the department column and the add dialog: `undefined` while `main`
 * loads or when it could not be read; `[]` when the repository has no `main` yet. Not read while
 * `enabled` is false (a non-admin sees none of it).
 */
export function useMainDepartments(enabled = true): readonly DepartmentChoice[] | undefined {
  const { locale } = useLocale();
  const main = useQuery({ ...compiledQuery(DEFAULT_REF), enabled });
  const model = main.data?.model;
  const missing = main.error instanceof ApiRequestError && main.error.code === "ref_not_found";
  return useMemo(
    () => (model !== undefined ? departmentChoices(model, locale) : missing ? [] : undefined),
    [model, missing, locale],
  );
}

/**
 * `main`'s org structure for the project briefing's notes (`orgTree`, ADR-0017, update
 * 2026-12-12): `undefined` while `main` loads or when it could not be read; `[]` when the
 * repository has no `main` yet or `main` declares no org element. Not read while `enabled` is
 * false.
 */
export function useMainOrgTree(enabled = true): readonly OrgTreeNode[] | undefined {
  return useMainOrgTreeState(enabled).tree;
}

/**
 * `useMainOrgTree` with the read's outcome: `failed` once `main` could not be read (other than
 * an empty repository) and no earlier result is at hand, with `retry` to read it again (#428).
 */
export function useMainOrgTreeState(enabled = true): {
  readonly tree: readonly OrgTreeNode[] | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
} {
  const { locale } = useLocale();
  const main = useQuery({ ...compiledQuery(DEFAULT_REF), enabled });
  const model = main.data?.model;
  const missing = main.error instanceof ApiRequestError && main.error.code === "ref_not_found";
  const tree = useMemo(
    () => (model !== undefined ? orgTree(model, locale) : missing ? [] : undefined),
    [model, missing, locale],
  );
  const { refetch } = main;
  return {
    tree,
    failed: tree === undefined && main.isError,
    retry: useCallback(() => void refetch(), [refetch]),
  };
}

/**
 * The ids a new department cannot take on `main` (`takenDepartmentIds`: its top-level elements,
 * with their names), for the typed department of both add dialogs. Empty while `main` loads, when
 * it could not be read or when there is no `main`: the server's `ensureDepartment` still refuses
 * such an id later. Not read while `enabled` is false.
 */
export function useMainTakenIds(enabled = true): ReadonlyMap<string, string> {
  const main = useQuery({ ...compiledQuery(DEFAULT_REF), enabled });
  const model = main.data?.model;
  return useMemo(() => takenDepartmentIds(model), [model]);
}

/**
 * "Key-User (Vertrieb)" for a KeyUser mapping (the department's name on `main`, else its id), the
 * role word for the others.
 */
export function useMappingRole(
  departments: readonly DepartmentChoice[] | undefined,
): (mapping: Pick<RoleMapping, "role" | "department">) => string {
  const { t } = useTranslation();
  return useCallback((mapping) => roleText(t, mapping, departments), [t, departments]);
}

function roleText(
  t: TFunction,
  mapping: Pick<RoleMapping, "role" | "department">,
  departments: readonly DepartmentChoice[] | undefined,
): string {
  const role = t(`role.${mapping.role}`);
  if (mapping.department === null) return role;
  const lookup = lookUpDepartment(departments, mapping.department);
  return `${role} (${lookup.kind === "known" ? lookup.name : mapping.department})`;
}

/**
 * `/admin/role-mappings` (docs/design/README.md, "Administration · Rollen-Zuordnung"): which IdP
 * group gets which role, a KeyUser mapping with its department. "Zuordnung hinzufügen" opens the
 * add dialog, "Entfernen" asks first; the list reloads after each change. Admins only: others get
 * the "Nur für Administratoren." note, and the server refuses the routes anyway.
 */
export function RoleMappingsPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const mappings = useQuery({ ...roleMappingsQuery, enabled: admin });
  const departments = useMainDepartments(admin);
  const taken = useMainTakenIds(admin);
  const forbidden = isForbidden(mappings.error);
  useReloadSessionWhenForbidden(forbidden);
  const methods = useAuthMethods();
  const localAdmin = methods.data?.local;
  const roleOf = useMappingRole(departments);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RoleMapping>();
  const [status, setStatus] = useState("");
  const headingId = useId();
  const statusLine = useRef<HTMLParagraphElement>(null);
  const named = (mapping: RoleMapping) => ({ group: mapping.group, role: roleOf(mapping) });

  let body: ReactNode;
  if (mappings.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("admin.roleMappings.loading")}
      </p>
    );
  } else if (mappings.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("admin.roleMappings.loadError")}
        </p>
        <Button onClick={() => void mappings.refetch()}>{t("admin.roleMappings.retry")}</Button>
      </div>
    );
  } else if (mappings.data.mappings.length === 0) {
    body = (
      <p className="px-[18px] py-6 text-sm text-text-3">
        {t(
          localAdmin === false
            ? "admin.roleMappings.emptyWithoutLocalAdmin"
            : "admin.roleMappings.empty",
        )}
      </p>
    );
  } else {
    body = (
      <MappingTable
        mappings={mappings.data.mappings}
        departments={departments}
        roleOf={roleOf}
        onRemove={setRemoving}
      />
    );
  }

  return (
    <AdminPage
      title={t("admin.roleMappings.title")}
      subtitle={t("admin.roleMappings.subtitle")}
      forbidden={forbidden}
      action={
        <Button variant="primary" onClick={() => setAdding(true)}>
          {t("admin.roleMappings.add")}
        </Button>
      }
    >
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("admin.roleMappings.panel")}
          </h2>
          {mappings.isSuccess && (
            <span className="text-[13px] text-text-3">
              {t("admin.roleMappings.count", { count: mappings.data.mappings.length })}
            </span>
          )}
        </div>
        {/* Additions and removals are announced here, above the table. */}
        <p
          ref={statusLine}
          role="status"
          tabIndex={-1}
          className={cn("px-[18px] text-[13px] text-text-2 outline-none", status !== "" && "pt-3")}
        >
          {status}
        </p>
        {body}
      </section>
      <AddMappingDialog
        open={adding}
        departments={departments}
        taken={taken}
        onClose={() => setAdding(false)}
        onAdded={(mapping) => {
          setAdding(false);
          setStatus(t("admin.roleMappings.added", named(mapping)));
        }}
      />
      <RemoveMappingDialog
        mapping={removing}
        mappings={mappings.data?.mappings ?? []}
        localAdmin={localAdmin}
        roleOf={roleOf}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRemoving(undefined)}
        onRemoved={(mapping, gone) => {
          setRemoving(undefined);
          setStatus(
            t(gone ? "admin.roleMappings.alreadyRemoved" : "admin.roleMappings.removed", {
              ...named(mapping),
            }),
          );
        }}
      />
    </AdminPage>
  );
}

function MappingTable(props: {
  readonly mappings: readonly RoleMapping[];
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly roleOf: (mapping: RoleMapping) => string;
  readonly onRemove: (mapping: RoleMapping) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[720px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.roleMappings.column.group")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleMappings.column.role")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleMappings.column.department")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleMappings.column.created")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              <span className="sr-only">{t("admin.roleMappings.column.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.mappings.map((mapping) => (
            <tr key={mapping.id} className="border-border border-b last:border-b-0">
              <td className={cn(CELL, "break-all px-[18px] font-mono text-xs")}>{mapping.group}</td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>{t(`role.${mapping.role}`)}</td>
              <td className={cn(CELL, "px-2")}>
                <DepartmentCell department={mapping.department} departments={props.departments} />
              </td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>
                <time dateTime={mapping.createdAt}>
                  {formatDateTime(locale, mapping.createdAt)}
                </time>
              </td>
              <td className={cn(CELL, "px-[18px] text-right")}>
                <Button
                  className="min-h-9"
                  aria-label={t("admin.roleMappings.removeNamed", {
                    group: mapping.group,
                    role: props.roleOf(mapping),
                  })}
                  onClick={() => props.onRemove(mapping)}
                >
                  {t("admin.roleMappings.remove")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * ABTEILUNG (Rollen-Zuordnung and Direkte Rollen): the department's name on `main` with its id in
 * Plex Mono 12px `text-3` below; an id `main` does not declare shows the id with "nicht in main";
 * "–" for the other roles.
 */
export function DepartmentCell(props: {
  readonly department: string | null;
  readonly departments: readonly DepartmentChoice[] | undefined;
}) {
  const { t } = useTranslation();
  if (props.department === null) return "–";
  const lookup = lookUpDepartment(props.departments, props.department);
  const id = <span className="font-mono text-text-3 text-xs">{props.department}</span>;
  if (lookup.kind === "known") {
    return (
      <span className="flex flex-col">
        <span>{lookup.name}</span>
        {id}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {id}
      {lookup.kind === "unknown" && <Chip>{t("admin.roleMappings.notInMain")}</Chip>}
    </span>
  );
}
