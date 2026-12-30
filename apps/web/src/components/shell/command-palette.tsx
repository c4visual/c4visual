import { AUDIENCES, ROUTES, roleAllows } from "@c4visual/api-contract";
import { locales } from "@c4visual/i18n";
import { useNavigate } from "@tanstack/react-router";
import { useCommandState } from "cmdk";
import {
  BellIcon,
  BookOpenIcon,
  FileSearchIcon,
  KeyRoundIcon,
  LanguagesIcon,
  LockKeyholeIcon,
  MonitorIcon,
  MoonIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SunIcon,
  UsersIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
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
  ADMIN_PAGES,
  ARCHITECTURE_ENTRY_ID,
  ARCHITECTURE_TABLES,
  DIAGNOSTICS_ENTRY_ID,
  KPI_TABS,
  KPIS_ENTRY_ID,
  MASTER_DATA_ENTRY_ID,
  MASTER_DATA_TABS,
  type NavEntry,
  navEntriesFor,
} from "./navigation";
import { useNavigationCollapse } from "./navigation-collapse";
import { NamedPagesGroup, PageCommandItem, type PalettePage } from "./page-command";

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
  // A new set each time cmdk filters: an entry that takes another place (`NamedPagesGroup`) leaves the count as it was.
  const groups = useCommandState((state) => state.filtered.groups);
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
  }, [search, count, groups, value]);
  return <span ref={mark} hidden />;
}

const THEME_ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon } as const;

/**
 * Ctrl+K command palette: once the search has text, open the page of exactly that name ("Seite",
 * first), jump to an element of the model at the current ref ("Elemente": every kind, technical parts in Expert mode; also by a
 * description, vendor, category, tag or property value: "Weitere Elemente"), to a document by a
 * word of its text ("In Anleitungen", last, asked of the server) or to
 * the diagnostics filtered by Medienbrüche or shadow IT (after "Diagnosen") or by any code, found by its
 * number or its name ("Befunde", below the elements); on the
 * editor page "Datei öffnen" with its key, Ctrl+P or ⌘ P (the editor's file search); open a
 * view, the editor (Expert mode, "Editor öffnen"), the diagnostics or one of the two tables of
 * "Architektur" ("Schnittstellen", "Prozesse × Systeme") at the current ref, start
 * an upload (experts), open the API tokens ("API-Tokens
 * verwalten", every role), the notifications ("Benachrichtigungen", while the server sends mails:
 * ADR-0036) and, for admins, every page of the Administration (`ADMIN_PAGES`, the list of its tabs),
 * switch the audience mode, the theme and the language, and, from 780px, collapse or expand the navigation ("Menü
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

  const viewPage = (view: NavEntry): PalettePage => ({
    value: `view:${view.id}`,
    title: t(view.title),
    names: [t(view.label)],
    hint: t(view.hint),
    icon: view.icon,
    onSelect: run(() => {
      void navigate({ to: view.to, params: { ref: currentRef } });
    }),
  });
  // The tables of "Architektur" follow its entry („Datenquellen“ in Expert mode), the tab
  // "Berichte" the entry "Kennzahlen", the tab "Bewegungsdaten" the entry "Stammdaten" in
  // the modes that show it.
  const tabsOf = (view: NavEntry): PalettePage[] => {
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
            : [];
    return tabs.map((tab) => ({
      value: `view:${tab.id}`,
      title: t(tab.title),
      names: [],
      keywords: [t(view.label)],
      hint: t(tab.hint),
      icon: tab.icon,
      onSelect: run(() => {
        void navigate({
          to: tab.to,
          params: { ref: currentRef },
          ...("search" in tab ? { search: tab.search } : {}),
        });
      }),
    }));
  };
  const views = navEntriesFor(audience, areas).map((view) => ({
    id: view.id,
    pages: [viewPage(view), ...tabsOf(view)],
  }));
  const accountPages: PalettePage[] = visitor
    ? []
    : [
        {
          value: "account:api-tokens",
          title: t("shell.palette.apiTokens"),
          names: [t("account.apiTokens.title")],
          hint: t("shell.palette.apiTokensHint"),
          icon: KeyRoundIcon,
          onSelect: run(() => {
            void navigate({ to: "/account/api-tokens" });
          }),
        },
        ...(session?.mail === true
          ? [
              {
                value: "account:notifications",
                title: t("shell.palette.notifications"),
                names: [t("account.notifications.title")],
                hint: t("shell.palette.notificationsHint"),
                icon: BellIcon,
                onSelect: run(() => {
                  void navigate({ to: "/account/notifications" });
                }),
              },
            ]
          : []),
        // A local account only (ADR-0038): anyone else's password is not the app's.
        ...(session?.localAccount === true
          ? [
              {
                value: "account:password",
                title: t("shell.palette.password"),
                names: [t("account.password.title")],
                hint: t("shell.palette.passwordHint"),
                icon: LockKeyholeIcon,
                onSelect: run(() => {
                  void navigate({ to: "/account/password" });
                }),
              },
            ]
          : []),
      ];
  const adminPages: PalettePage[] = admin
    ? ADMIN_PAGES.map((page) => ({
        value: `admin:${page.id}`,
        title: t(page.title),
        names: [t(page.tab)],
        hint: t(page.hint),
        icon: page.icon,
        onSelect: run(() => {
          void navigate({ to: page.to });
        }),
      }))
    : [];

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
        <NamedPagesGroup
          pages={[...views.flatMap(({ pages }) => pages), ...accountPages, ...adminPages]}
        />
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
          {views.map(({ id, pages }) => (
            <Fragment key={id}>
              {pages.map((page) => (
                <PageCommandItem key={page.value} page={page} />
              ))}
              {/* The diagnostic search aliases follow "Diagnosen" while the search has text. */}
              {id === DIAGNOSTICS_ENTRY_ID && (
                <DiagnosticAliasItems currentRef={currentRef} run={run} />
              )}
            </Fragment>
          ))}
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
        {accountPages.length > 0 && (
          <CommandGroup heading={t("shell.palette.account")}>
            {accountPages.map((page) => (
              <PageCommandItem key={page.value} page={page} />
            ))}
          </CommandGroup>
        )}
        {adminPages.length > 0 && (
          <CommandGroup heading={t("shell.palette.administration")}>
            {adminPages.map((page) => (
              <PageCommandItem key={page.value} page={page} />
            ))}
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
