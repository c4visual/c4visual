import { AUDIENCES, ROUTES, roleAllows } from "@c4visual/api-contract";
import { locales } from "@c4visual/i18n";
import { useNavigate } from "@tanstack/react-router";
import { useCommandState } from "cmdk";
import {
  BellIcon,
  BookOpenIcon,
  FileSearchIcon,
  FileWarningIcon,
  HistoryIcon,
  KeyRoundIcon,
  LanguagesIcon,
  LockKeyholeIcon,
  MailIcon,
  MessageCircleWarningIcon,
  MonitorIcon,
  MoonIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  ShieldIcon,
  SunIcon,
  ToggleRightIcon,
  UserCogIcon,
  UserPlusIcon,
  UserSearchIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  DiagnosticAliasItems,
  DiagnosticCodeGroup,
} from "../../features/diagnostics/diagnostic-command";
import { DocumentCommandGroup } from "../../features/documents/document-command";
import { ElementCommandGroup, paletteFilter } from "../../features/element/element-command";
import { UploadCommandGroup } from "../../features/upload/upload-command";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { audienceGuide } from "../../lib/help";
import { browserIsApple } from "../../lib/platform";
import { useAudience } from "../../preferences/audience-provider";
import { THEME_PREFERENCES } from "../../theme/theme";
import { useTheme } from "../../theme/theme-provider";
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandItemHint,
  CommandList,
} from "../ui/command";
import { useCommandPalette } from "./command-palette-context";
import { AUDIENCE_LABELS } from "./mode-switcher";
import {
  ARCHITECTURE_ENTRY_ID,
  ARCHITECTURE_TABLES,
  DIAGNOSTICS_ENTRY_ID,
  KPI_TABS,
  KPIS_ENTRY_ID,
  MASTER_DATA_ENTRY_ID,
  MASTER_DATA_TABS,
  navEntriesFor,
} from "./navigation";
import { useNavigationCollapse } from "./navigation-collapse";

/**
 * Keeps the first entry highlighted after each change of the search, until somebody moves the highlight with a key
 * or the mouse. cmdk does so while one types; after a pasted text it keeps the entry of the search before, or
 * one it matched loosely further down, and Enter opened nothing or the wrong page.
 */
function FirstEntryHighlighted() {
  const mark = useRef<HTMLSpanElement>(null);
  const moved = useRef(false);
  const own = useRef(false);
  const search = useCommandState((state) => state.search);
  const count = useCommandState((state) => state.filtered.count);
  const value = useCommandState((state) => state.value);
  useEffect(() => {
    const palette = mark.current?.closest("[cmdk-root]");
    // Before cmdk's own handlers; a key that types changes the search next, which starts anew.
    const move = () => {
      if (!own.current) moved.current = true;
    };
    palette?.addEventListener("keydown", move, true);
    palette?.addEventListener("pointermove", move, true);
    return () => {
      palette?.removeEventListener("keydown", move, true);
      palette?.removeEventListener("pointermove", move, true);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each search
  useEffect(() => {
    moved.current = false;
  }, [search]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them may change the list
  useEffect(() => {
    const palette = mark.current?.closest("[cmdk-root]");
    const first = palette?.querySelector("[cmdk-item]");
    if (moved.current || first == null || first.getAttribute("data-value") === value) return;
    // cmdk's own way to its first entry: Home.
    own.current = true;
    palette?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    own.current = false;
  }, [search, count, value]);
  return <span ref={mark} hidden />;
}

const THEME_ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon } as const;

/**
 * Ctrl+K command palette: once the search has text, jump to an element of the model at the
 * current ref ("Elemente": every kind, technical parts in Expert mode; also by a
 * description, vendor, category, tag or property value: "Weitere Elemente"), to a document by a
 * word of its text ("In Anleitungen", last, asked of the server) or to
 * the diagnostics filtered by Medienbrüche or shadow IT (after "Diagnosen") or by any code, found by its
 * number or its name ("Befunde", below the elements); on the
 * editor page "Datei öffnen" with its key, Ctrl+P or ⌘ P (the editor's file search); open a
 * view, the editor (Expert mode, "Editor öffnen"), the diagnostics or one of the two tables of
 * "Architektur" ("Schnittstellen", "Prozesse × Systeme") at the current ref, start
 * an upload (experts), open the API tokens ("API-Tokens
 * verwalten", every role), the notifications ("Benachrichtigungen", while the server sends mails:
 * ADR-0036) and, for admins, the Administration pages ("Rollen-Zuordnung",
 * "Direkte Rollen", "Personen", "Protokoll", "Alle API-Tokens", "E-Mail"), switch the audience
 * mode, the theme and the language, and, from 780px, collapse or expand the navigation ("Menü
 * ein-/ausklappen", Ctrl/⌘ B). The visitor of a public demo (ADR-0037) has no account
 * pages, so no "Konto" group: the server refuses the token list for it.
 */
export function CommandPalette({ currentRef }: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const { open, setOpen, openFile } = useCommandPalette();
  const navigate = useNavigate();
  const { audience, setAudience } = useAudience();
  const areas = useAreas(currentRef);
  const { preference, setPreference } = useTheme();
  const { locale, setLocale } = useLocale();
  const { data: session } = useSession();
  const admin = roleAllows(ROUTES.listRoleMappings.role, session?.role);
  const visitor = session?.visitor === true;
  const help = audienceGuide({ audience, locale, role: session?.role });
  const navigation = useNavigationCollapse();
  const NavigationIcon = navigation.collapsed ? PanelLeftOpenIcon : PanelLeftCloseIcon;

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t("shell.palette.title")}
      description={t("shell.palette.description")}
      closeLabel={t("shell.palette.close", { key: t("shell.palette.closeHint") })}
      closeHint={t("shell.palette.closeHint")}
      commandProps={{ filter: paletteFilter }}
    >
      <CommandInput
        aria-label={t("shell.palette.search")}
        placeholder={t("shell.palette.placeholder")}
      />
      <FirstEntryHighlighted />
      <CommandList label={t("shell.palette.results")}>
        <ElementCommandGroup currentRef={currentRef} part="names" run={run} />
        {openFile !== undefined && (
          <CommandGroup heading={t("editor.palette.group")}>
            <CommandItem
              value="editor:open-file"
              keywords={[t("editor.quickOpen.title"), t("editor.quickOpen.description")]}
              onSelect={run(openFile)}
            >
              <FileSearchIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("editor.quickOpen.title")}</b>
              <CommandItemHint>
                {t(browserIsApple() ? "editor.quickOpen.shortcutMac" : "editor.quickOpen.shortcut")}
              </CommandItemHint>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading={t("shell.palette.views")}>
          {navEntriesFor(audience, areas).flatMap((view) => {
            const Icon = view.icon;
            const entry = (
              <CommandItem
                key={view.id}
                value={`view:${view.id}`}
                keywords={[t(view.title), t(view.label), t(view.hint)]}
                onSelect={run(() => {
                  void navigate({ to: view.to, params: { ref: currentRef } });
                })}
              >
                <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                <b>{t(view.title)}</b>
                <CommandItemHint>{t(view.hint)}</CommandItemHint>
              </CommandItem>
            );
            // The diagnostic search aliases follow "Diagnosen" while the search has text.
            if (view.id === DIAGNOSTICS_ENTRY_ID) {
              return [
                entry,
                <DiagnosticAliasItems key="diagnostic-aliases" currentRef={currentRef} run={run} />,
              ];
            }
            // The tables of "Architektur" follow its entry („Datenquellen“ in Expert mode), the tab
            // "Berichte" the entry "Kennzahlen", the tab "Bewegungsdaten" the entry "Stammdaten" in
            // the modes that show it.
            const tabs =
              view.id === ARCHITECTURE_ENTRY_ID
                ? ARCHITECTURE_TABLES.filter(
                    (tab) =>
                      (tab.audiences as readonly string[]).includes(audience) &&
                      (!("roles" in tab) ||
                        (tab.roles as readonly string[]).includes(session?.role ?? "")) &&
                      (!("area" in tab) || areas.isOn(tab.area)),
                  )
                : view.id === KPIS_ENTRY_ID
                  ? KPI_TABS
                  : view.id === MASTER_DATA_ENTRY_ID
                    ? MASTER_DATA_TABS.filter((tab) =>
                        (tab.audiences as readonly string[]).includes(audience),
                      )
                    : undefined;
            if (tabs === undefined) return [entry];
            return [
              entry,
              ...tabs.map((table) => {
                const TableIcon = table.icon;
                return (
                  <CommandItem
                    key={table.id}
                    value={`view:${table.id}`}
                    keywords={[t(table.title), t(view.label), t(table.hint)]}
                    onSelect={run(() => {
                      void navigate({
                        to: table.to,
                        params: { ref: currentRef },
                        ...("search" in table ? { search: table.search } : {}),
                      });
                    })}
                  >
                    <TableIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                    <b>{t(table.title)}</b>
                    <CommandItemHint>{t(table.hint)}</CommandItemHint>
                  </CommandItem>
                );
              }),
            ];
          })}
        </CommandGroup>
        <UploadCommandGroup run={run} />
        <CommandGroup heading={t("shell.help.label")}>
          <CommandItem
            value="help:guide"
            keywords={[t("shell.help.label"), "help", "Hilfe"]}
            onSelect={run(() => {
              window.open(help.href, "_blank", "noopener,noreferrer");
            })}
          >
            <BookOpenIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            <b>{t("shell.help.label")}</b>
            <CommandItemHint>
              {t(help.fallback ? "shell.help.englishHint" : "shell.help.hint")}
            </CommandItemHint>
          </CommandItem>
        </CommandGroup>
        {!visitor && (
          <CommandGroup heading={t("shell.palette.account")}>
            <CommandItem
              value="account:api-tokens"
              keywords={[t("shell.palette.apiTokens"), t("shell.palette.apiTokensHint")]}
              onSelect={run(() => {
                void navigate({ to: "/account/api-tokens" });
              })}
            >
              <KeyRoundIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.apiTokens")}</b>
              <CommandItemHint>{t("shell.palette.apiTokensHint")}</CommandItemHint>
            </CommandItem>
            {session?.mail === true && (
              <CommandItem
                value="account:notifications"
                keywords={[t("shell.palette.notifications"), t("shell.palette.notificationsHint")]}
                onSelect={run(() => {
                  void navigate({ to: "/account/notifications" });
                })}
              >
                <BellIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                <b>{t("shell.palette.notifications")}</b>
                <CommandItemHint>{t("shell.palette.notificationsHint")}</CommandItemHint>
              </CommandItem>
            )}
            {/* A local account only (ADR-0038): anyone else's password is not the app's. */}
            {session?.localAccount === true && (
              <CommandItem
                value="account:password"
                keywords={[t("shell.palette.password"), t("shell.palette.passwordHint")]}
                onSelect={run(() => {
                  void navigate({ to: "/account/password" });
                })}
              >
                <LockKeyholeIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                <b>{t("shell.palette.password")}</b>
                <CommandItemHint>{t("shell.palette.passwordHint")}</CommandItemHint>
              </CommandItem>
            )}
          </CommandGroup>
        )}
        {admin && (
          <CommandGroup heading={t("shell.palette.administration")}>
            <CommandItem
              value="admin:role-mappings"
              keywords={[t("shell.palette.roleMappings"), t("shell.palette.roleMappingsHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/role-mappings" });
              })}
            >
              <ShieldIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.roleMappings")}</b>
              <CommandItemHint>{t("shell.palette.roleMappingsHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:role-assignments"
              keywords={[
                t("shell.palette.roleAssignments"),
                t("shell.palette.roleAssignmentsHint"),
              ]}
              onSelect={run(() => {
                void navigate({ to: "/admin/role-assignments" });
              })}
            >
              <UserCogIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.roleAssignments")}</b>
              <CommandItemHint>{t("shell.palette.roleAssignmentsHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:local-accounts"
              keywords={[t("shell.palette.localAccounts"), t("shell.palette.localAccountsHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/local-accounts" });
              })}
            >
              <UserPlusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.localAccounts")}</b>
              <CommandItemHint>{t("shell.palette.localAccountsHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:people"
              keywords={[t("shell.palette.people"), t("shell.palette.peopleHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/people" });
              })}
            >
              <UserSearchIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.people")}</b>
              <CommandItemHint>{t("shell.palette.peopleHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:audit"
              keywords={[t("shell.palette.audit"), t("shell.palette.auditHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/audit" });
              })}
            >
              <HistoryIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.audit")}</b>
              <CommandItemHint>{t("shell.palette.auditHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:api-tokens"
              keywords={[t("shell.palette.allApiTokens"), t("shell.palette.allApiTokensHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/api-tokens" });
              })}
            >
              <KeyRoundIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.allApiTokens")}</b>
              <CommandItemHint>{t("shell.palette.allApiTokensHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:areas"
              keywords={[t("admin.areas.title"), t("admin.areas.subtitle")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/areas" });
              })}
            >
              <ToggleRightIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("admin.areas.title")}</b>
              <CommandItemHint>{t("admin.areas.subtitle")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:mail"
              keywords={[t("shell.palette.mail"), t("shell.palette.mailHint")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/mail" });
              })}
            >
              <MailIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.palette.mail")}</b>
              <CommandItemHint>{t("shell.palette.mailHint")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:work-instructions"
              keywords={[t("admin.tabs.workInstructions"), t("admin.workInstructions.title")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/work-instructions" });
              })}
            >
              <FileWarningIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("admin.tabs.workInstructions")}</b>
              <CommandItemHint>{t("admin.workInstructions.title")}</CommandItemHint>
            </CommandItem>
            <CommandItem
              value="admin:reader-reports"
              keywords={[t("admin.tabs.readerReports"), t("admin.readerReports.title")]}
              onSelect={run(() => {
                void navigate({ to: "/admin/reader-reports" });
              })}
            >
              <MessageCircleWarningIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("admin.tabs.readerReports")}</b>
              <CommandItemHint>{t("admin.readerReports.title")}</CommandItemHint>
            </CommandItem>
          </CommandGroup>
        )}
        {navigation.available && (
          <CommandGroup heading={t("shell.nav.label")}>
            <CommandItem
              value="navigation:toggle"
              keywords={[
                t("shell.nav.toggle"),
                t("shell.nav.collapse"),
                t("shell.nav.expand"),
                t("shell.nav.label"),
              ]}
              onSelect={run(navigation.toggle)}
            >
              <NavigationIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t("shell.nav.toggle")}</b>
              <CommandItemHint>
                {t(browserIsApple() ? "shell.nav.shortcutMac" : "shell.nav.shortcut")}
              </CommandItemHint>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading={t("shell.mode.label")}>
          {AUDIENCES.map((mode) => (
            <CommandItem
              key={mode}
              value={`mode:${mode}`}
              keywords={[t(AUDIENCE_LABELS[mode].label), t(AUDIENCE_LABELS[mode].subtitle)]}
              aria-current={mode === audience ? "true" : undefined}
              onSelect={run(() => setAudience(mode))}
            >
              <UsersIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b>{t(AUDIENCE_LABELS[mode].label)}</b>
              <CommandItemHint>{t(AUDIENCE_LABELS[mode].subtitle)}</CommandItemHint>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading={t("shell.theme.label")}>
          {THEME_PREFERENCES.map((option) => {
            const Icon = THEME_ICONS[option];
            return (
              <CommandItem
                key={option}
                value={`theme:${option}`}
                keywords={[t(`shell.theme.${option}`), t("shell.theme.label")]}
                aria-current={option === preference ? "true" : undefined}
                onSelect={run(() => setPreference(option))}
              >
                <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                <b>{t(`shell.theme.${option}`)}</b>
              </CommandItem>
            );
          })}
        </CommandGroup>
        <CommandGroup heading={t("shell.language.label")}>
          {locales.map((option) => (
            <CommandItem
              key={option}
              value={`language:${option}`}
              keywords={[t(`shell.language.names.${option}`), t("shell.language.label")]}
              aria-current={option === locale ? "true" : undefined}
              onSelect={run(() => setLocale(option))}
            >
              <LanguagesIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <b lang={option}>{t(`shell.language.names.${option}`)}</b>
            </CommandItem>
          ))}
        </CommandGroup>
        {/* Last: the elements found only by a description, vendor, tag …. */}
        <ElementCommandGroup currentRef={currentRef} part="fullText" run={run} />
        {/* Below them: what the server finds in the texts of documents, once it is there. */}
        <DiagnosticCodeGroup currentRef={currentRef} run={run} />
        <DocumentCommandGroup currentRef={currentRef} run={run} />
      </CommandList>
    </CommandDialog>
  );
}
