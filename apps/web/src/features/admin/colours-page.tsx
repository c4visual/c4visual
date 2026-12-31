import {
  type ColourProfile,
  type ColourProfileId,
  colourOfName,
  PALETTE_COLOURS,
  type PaletteColour,
  type ProfileColours,
  STANDARD_COLOUR_PROFILE,
} from "@c4visual/api-contract";
import { PALETTE_CLASSES, propertySwatchClass, propertyTextClass } from "@c4visual/diagram-ui";
import {
  DATA_MODEL_COLOR_PROPERTY,
  PROCESS_MAP_DEPARTMENT_PROPERTY,
  type ViewLabel,
  type ViewPropertyFacet,
} from "@c4visual/views";
import { standardColours } from "@c4visual/views/export";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChangedNote, Changes, usePause } from "../../components/changed-note";
import { LeaveDialog } from "../../components/leave-dialog";
import { useLastRef } from "../../components/shell/last-ref";
import { Button } from "../../components/ui/button";
import { orUnknown } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { isForbidden } from "../../lib/auth";
import { ChangedMeanwhile, knownSince, whySaveFailed } from "../../lib/changed-meanwhile";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { colourProfilesQuery, useColourProfile } from "../../preferences/colour-profile";
import { useCompiled } from "../views/compiled";
import { enumLabel, usePlainT } from "../views/text";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  DeleteProfileDialog,
  type NameDialogMode,
  ProfileNameDialog,
} from "./colour-profile-dialogs";
import {
  type ColourChanges,
  type ColourClash,
  type ColourProperty,
  changedTo,
  changesFrom,
  changesSince,
  colourProperties,
  flatProfile,
  type LostProfile,
  NO_CHANGES,
  profileOf,
  profileProblem,
  sameColours,
  useSetDefaultColourProfile,
  useUpdateColourProfile,
  withChanges,
  withColour,
  withoutProperty,
} from "./colours";

/** The text button of a section's „Zurücksetzen“ (the diagram panel's text buttons). */
const TEXT_BUTTON =
  "cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover disabled:cursor-default disabled:text-text-muted disabled:no-underline";

/** The profile a dialog acts on, and what it does. */
type DialogState =
  | { readonly kind: "name"; readonly mode: NameDialogMode; readonly profile?: ColourProfile }
  | { readonly kind: "delete"; readonly profile: ColourProfile };

/** The chosen profile's colours as changed, not saved yet. */
interface Draft {
  readonly id: ColourProfileId;
  readonly changes: ColourChanges;
  /** The save before, when nobody knows yet whether it came in. */
  readonly lost?: LostProfile | undefined;
  /** When the list had been loaded then: anything loaded later settles it. */
  readonly lostAt?: number | undefined;
}

/**
 * `/admin/colours` (ADR-0039): the colour profiles of
 * „Einfärben nach“. „Profile“ lists „Standard“ (built in, never edited or deleted) and the saved
 * profiles, the company default marked, each with „Bearbeiten“, „Als Unternehmensstandard
 * festlegen“, „Duplizieren“, „Umbenennen“ and „Löschen“. The panel below shows the chosen
 * profile's colours: per property its values, each with „Standard“ and the ten palette colours as
 * radio buttons beside a sample of its look; „Zurücksetzen“ per property, „Alles auf Standard
 * zurücksetzen“ per profile. Changes stay a draft until „Speichern“ in the save bar, which sticks
 * to the bottom of the window while there is one; leaving the page, opening another profile or a
 * dialog that opens one asks first, as the process editor does. When the admin sees
 * another profile than the company default themselves, a note says so. "nicht angegeben" is not
 * listed: it stays the neutral grey. Admins only: others get the note and fetch nothing.
 * „Standard“ shows its default colours (ADR-0039 update 2026-11-30) read-only, each value's
 * colour checked; in a saved profile a value without its own colour has „Standard“ checked and
 * its sample shows the default it falls back to.
 */
export function ColoursPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const admin = useIsAdmin();
  const query = useQuery({ ...colourProfilesQuery, enabled: admin });
  const compiled = useCompiled(useLastRef());
  const setDefault = useSetDefaultColourProfile();
  const seen = useColourProfile();
  const forbidden = isForbidden(query.error) || isForbidden(setDefault.error);
  useReloadSessionWhenForbidden(forbidden);
  const [selected, setSelected] = useState<ColourProfileId>(STANDARD_COLOUR_PROFILE);
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const [dialog, setDialog] = useState<DialogState | undefined>(undefined);
  const [status, setStatus] = useState("");
  // What waits for „Verwerfen“ in the leave dialog: another profile, or a dialog that opens one.
  const [pending, setPending] = useState<
    { readonly run: () => void; readonly discarding: boolean } | undefined
  >(undefined);

  const profiles = query.data?.profiles ?? [];
  const defaultProfile = query.data?.defaultProfile ?? STANDARD_COLOUR_PROFILE;
  const current = profiles.find((profile) => profile.id === selected);
  const standardName = t("admin.colours.standard");
  const saved: ProfileColours = current?.colours ?? {};
  const changes = current !== undefined && draft?.id === current.id ? draft.changes : NO_CHANGES;
  /** The draft of this very profile: a save that ends late finds another one open. */
  const setOwn = (id: string, next: (was: Draft) => Partial<Draft>) =>
    setDraft((was) => (was?.id === id ? { ...was, ...next(was) } : was));
  if (
    current !== undefined &&
    draft?.id === current.id &&
    draft.lost !== undefined &&
    draft.lostAt !== query.dataUpdatedAt
  ) {
    const seen = { name: current.name, colours: withChanges(saved, changes, "seen") };
    const known = knownSince(flatProfile(seen), draft.lost, flatProfile(current));
    setDraft({ id: draft.id, changes: changesFrom(changes, profileOf(known).colours) });
  }
  const colours = withChanges(saved, changes, "to");
  const lost = draft?.id === current?.id ? draft?.lost : undefined;
  // As long as nobody knows what came in, the last word is still to be saved, also when it is the old one.
  const changed = current !== undefined && (!sameColours(colours, saved) || lost !== undefined);
  const nameOf = (id: ColourProfileId) =>
    id === STANDARD_COLOUR_PROFILE
      ? standardName
      : profiles.find((profile) => profile.id === id)?.name;
  const seenName = nameOf(seen.active);
  const defaultName = nameOf(defaultProfile);

  const blocker = useBlocker({
    shouldBlockFn: ({ current: from, next }) => changed && from.pathname !== next.pathname,
    enableBeforeUnload: () => changed,
    withResolver: true,
  });

  const select = (id: ColourProfileId) => {
    setSelected(id);
    setDraft(undefined);
  };
  /** Runs `action` at once without a draft, else once the leave dialog's „Verwerfen“ says so. */
  const guarded = (action: () => void, discarding = false) => {
    if (changed) setPending({ run: action, discarding });
    else action();
  };
  const makeDefault = (id: ColourProfileId, name: string) =>
    setDefault.mutate(id, {
      onSuccess: () => setStatus(t("admin.colours.defaultSet", { name })),
    });

  return (
    <AdminPage
      title={t("admin.colours.title")}
      subtitle={t("admin.colours.subtitle")}
      action={
        query.isSuccess ? (
          <Button
            variant="primary"
            onClick={() => guarded(() => setDialog({ kind: "name", mode: "create" }))}
          >
            {t("admin.colours.create")}
          </Button>
        ) : undefined
      }
      forbidden={forbidden}
    >
      <p role="status" className="text-sm text-text-2 empty:hidden">
        {status}
      </p>
      {setDefault.isError && !isForbidden(setDefault.error) && (
        <p role="alert" className="text-error-text text-sm">
          {t(orUnknown(setDefault.error, "admin.errors.failed"))}
        </p>
      )}
      {query.isSuccess &&
        seen.active !== defaultProfile &&
        seenName !== undefined &&
        defaultName !== undefined && (
          <AdminNote
            role="note"
            action={
              <Button
                onClick={() => {
                  seen.choose(undefined);
                  setStatus(t("admin.colours.followingDefault", { name: defaultName }));
                }}
              >
                {t("admin.colours.followDefault")}
              </Button>
            }
          >
            {t("admin.colours.seenSelf", { name: seenName, standard: defaultName })}
          </AdminNote>
        )}
      {query.isPending ? (
        <Panel title={t("admin.colours.profiles")}>
          <PanelMessage>{t("admin.colours.loading")}</PanelMessage>
        </Panel>
      ) : query.isError ? (
        <Panel
          title={t("admin.colours.profiles")}
          bodyClassName="flex flex-col items-start gap-3 p-[18px]"
        >
          <p role="alert" className="text-sm">
            {t("admin.colours.loadError")}
          </p>
          <Button onClick={() => void query.refetch()}>{t("admin.colours.retry")}</Button>
        </Panel>
      ) : (
        <>
          <Panel title={t("admin.colours.profiles")}>
            <ul className="m-0 list-none p-0" aria-label={t("admin.colours.profiles")}>
              <ProfileRow
                name={standardName}
                builtIn
                isDefault={defaultProfile === STANDARD_COLOUR_PROFILE}
                selected={selected === STANDARD_COLOUR_PROFILE}
                busy={setDefault.isPending}
                onEdit={() => {
                  if (selected !== STANDARD_COLOUR_PROFILE)
                    guarded(() => select(STANDARD_COLOUR_PROFILE));
                }}
                onDefault={() => makeDefault(STANDARD_COLOUR_PROFILE, standardName)}
                onDuplicate={() => guarded(() => setDialog({ kind: "name", mode: "duplicate" }))}
              />
              {profiles.map((profile) => (
                <ProfileRow
                  key={profile.id}
                  name={profile.name}
                  isDefault={defaultProfile === profile.id}
                  selected={selected === profile.id}
                  busy={setDefault.isPending}
                  onEdit={() => {
                    if (selected !== profile.id) guarded(() => select(profile.id));
                  }}
                  onDefault={() => makeDefault(profile.id, profile.name)}
                  onDuplicate={() =>
                    guarded(() => setDialog({ kind: "name", mode: "duplicate", profile }))
                  }
                  onRename={() => setDialog({ kind: "name", mode: "rename", profile })}
                  onDelete={() => setDialog({ kind: "delete", profile })}
                />
              ))}
            </ul>
          </Panel>
          <ProfileEditor
            // A fresh save state per profile: switching never carries one profile's error over.
            key={current?.id ?? STANDARD_COLOUR_PROFILE}
            profile={current}
            colours={colours}
            changes={changes}
            changed={changed}
            standardName={standardName}
            model={compiled.data?.model}
            onDraft={(next) => {
              if (current === undefined) return;
              const { id } = current;
              setDraft((was) => ({ ...(was?.id === id ? was : { id }), changes: next }));
            }}
            lost={lost}
            onLost={(id, next) =>
              setOwn(id, () => ({
                lost: next,
                lostAt: client.getQueryState(colourProfilesQuery.queryKey)?.dataUpdatedAt,
              }))
            }
            onKnown={(id, seen) =>
              setOwn(id, (was) => ({ lost: undefined, changes: changesFrom(was.changes, seen) }))
            }
            onSaved={({ name }) => {
              setDraft(undefined);
              setStatus(t("admin.colours.saved", { name }));
            }}
            onDiscard={() => guarded(() => undefined, true)}
            onDuplicate={() =>
              setDialog(
                current === undefined
                  ? { kind: "name", mode: "duplicate" }
                  : { kind: "name", mode: "duplicate", profile: current },
              )
            }
          />
        </>
      )}
      <ProfileNameDialog
        open={dialog?.kind === "name"}
        mode={dialog?.kind === "name" ? dialog.mode : "create"}
        profile={dialog?.kind === "name" ? dialog.profile : undefined}
        profiles={profiles}
        standardName={standardName}
        onClose={() => setDialog(undefined)}
        onDone={(stored, mode) => {
          setDialog(undefined);
          // A rename keeps the profile's id: the selection and its draft stay as they are. The
          // others open the new profile (they asked first, while a draft was open).
          if (mode !== "rename") select(stored.id);
          setStatus(
            t(
              mode === "rename"
                ? "admin.colours.renamed"
                : mode === "duplicate"
                  ? "admin.colours.duplicated"
                  : "admin.colours.created",
              { name: stored.name },
            ),
          );
        }}
      />
      <DeleteProfileDialog
        profile={dialog?.kind === "delete" ? dialog.profile : undefined}
        isDefault={dialog?.kind === "delete" && dialog.profile.id === defaultProfile}
        onClose={() => setDialog(undefined)}
        onDeleted={(profile) => {
          setDialog(undefined);
          if (selected === profile.id) select(STANDARD_COLOUR_PROFILE);
          setStatus(t("admin.colours.deleted", { name: profile.name }));
        }}
      />
      {/* „Änderungen verwerfen?“ before the draft goes: leaving the page, or another profile. */}
      <LeaveDialog
        open={blocker.status === "blocked" || pending !== undefined}
        title={t("admin.colours.leave.title")}
        description={t(
          pending?.discarding === true
            ? "admin.colours.leave.discardDescription"
            : "admin.colours.leave.description",
          { name: current?.name ?? standardName },
        )}
        leaveLabel={t("admin.colours.leave.discard")}
        keepLabel={t("admin.colours.leave.keep")}
        onLeave={() => {
          if (blocker.status === "blocked") {
            blocker.proceed();
            return;
          }
          const action = pending;
          setPending(undefined);
          setDraft(undefined);
          action?.run();
        }}
        onKeep={() => {
          if (blocker.status === "blocked") blocker.reset();
          setPending(undefined);
        }}
      />
    </AdminPage>
  );
}

/** One row of „Profile“: the name, its chips and its actions. */
function ProfileRow(props: {
  readonly name: string;
  readonly builtIn?: boolean;
  readonly isDefault: boolean;
  readonly selected: boolean;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onDefault: () => void;
  readonly onDuplicate: () => void;
  readonly onRename?: () => void;
  readonly onDelete?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-[18px] py-3 last:border-b-0",
        props.selected && "bg-surface-subtle",
      )}
      aria-current={props.selected ? "true" : undefined}
      data-profile={props.name}
    >
      <span className="flex min-w-0 flex-[1_1_220px] flex-wrap items-center gap-2">
        <span className="truncate font-semibold text-sm">{props.name}</span>
        {props.builtIn === true && <Chip>{t("admin.colours.builtIn")}</Chip>}
        {props.isDefault && <Chip tone="accent">{t("admin.colours.companyDefault")}</Chip>}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Button onClick={props.onEdit} aria-pressed={props.selected}>
          {t(props.builtIn === true ? "admin.colours.view" : "admin.colours.edit")}
        </Button>
        {!props.isDefault && (
          <Button onClick={props.onDefault} disabled={props.busy}>
            {t("admin.colours.makeDefault")}
          </Button>
        )}
        <Button onClick={props.onDuplicate}>{t("admin.colours.duplicate")}</Button>
        {props.onRename !== undefined && (
          <Button onClick={props.onRename}>{t("admin.colours.rename")}</Button>
        )}
        {props.onDelete !== undefined && (
          <Button onClick={props.onDelete}>{t("admin.colours.delete")}</Button>
        )}
      </span>
    </li>
  );
}

const ONLY_ON_THE_MAP: ReadonlySet<string> = new Set([
  PROCESS_MAP_DEPARTMENT_PROPERTY,
  "review_status",
]);

/**
 * The chosen profile's colours: „Standard“ read-only, a saved one as a draft (held by the page)
 * with „Alles auf Standard zurücksetzen“, and the save bar below the panel.
 */
function ProfileEditor(props: {
  /** `undefined`: „Standard“. */
  readonly profile: ColourProfile | undefined;
  /** The saved colours with what was changed here. */
  readonly colours: ProfileColours;
  readonly changes: ColourChanges;
  readonly lost: LostProfile | undefined;
  readonly onLost: (id: string, lost: LostProfile) => void;
  readonly onKnown: (id: string, seen: ProfileColours) => void;
  readonly changed: boolean;
  readonly standardName: string;
  readonly model: Parameters<typeof colourProperties>[0];
  readonly onDraft: (changes: ColourChanges) => void;
  readonly onSaved: (stored: ColourProfile) => void;
  readonly onDiscard: () => void;
  readonly onDuplicate: () => void;
}) {
  const { t } = useTranslation();
  // The two that colour only the map; what is saved for them stays.
  const hasMap = useAreas(DEFAULT_REF).isOn("valueStreams");
  const update = useUpdateColourProfile();
  const { profile, colours: draft, changed } = props;
  const readOnly = profile === undefined;
  const properties = colourProperties(props.model, draft);
  const shown = properties.filter(({ key }) => hasMap || !ONLY_ON_THE_MAP.has(key));
  /** What another admin has changed since, after a save that was refused for it (#1047). */
  const [since, setSince] = useState<readonly ColourClash[]>();
  const isPaused = usePause(since);
  // Back at what is stored there is nothing left to say, and the note must not come up again under the hand of whoever chooses on.
  if (since !== undefined && !changed) setSince(undefined);
  const problem =
    update.isError && !(update.error instanceof ChangedMeanwhile)
      ? profileProblem(update.error)
      : undefined;
  const edit = (next: ProfileColours) => {
    update.reset();
    props.onDraft(changedTo(profile?.colours ?? {}, props.changes, next, props.lost));
  };

  const save = () => {
    if (profile === undefined || isPaused) return;
    const { changes } = props;
    const { name, colours } = profile;
    const said = { name, colours: draft };
    const seen = { name, colours: withChanges(colours, changes, "seen") };
    update.mutate(
      {
        ...{ id: profile.id, said, seen, lost: props.lost },
        onLost: (next) => props.onLost(profile.id, next),
        onKnown: (known) => props.onKnown(profile.id, known.colours),
      },
      {
        onSuccess: (stored) => {
          setSince(undefined);
          props.onSaved(stored);
        },
        onError: (error) => {
          if (!(error instanceof ChangedMeanwhile)) return;
          const next = changesSince(
            (error.now as ColourProfile).colours,
            changes,
            profileOf(error.seen as ReturnType<typeof flatProfile>).colours,
          );
          setSince(next.clashes);
          // From here on they have seen it: saving again replaces it knowingly.
          props.onDraft(next.changes);
        },
      },
    );
  };

  return (
    <>
      <Panel
        title={t("admin.colours.editorTitle", { name: profile?.name ?? props.standardName })}
        hint={changed ? t("admin.colours.unsaved") : undefined}
        actions={
          readOnly ? undefined : (
            <Button
              disabled={update.isPending || Object.keys(draft).length === 0}
              onClick={() => edit({})}
            >
              {t("admin.colours.resetAll")}
            </Button>
          )
        }
        bodyClassName="flex flex-col gap-5 p-[18px]"
        data-colour-editor={profile?.id ?? STANDARD_COLOUR_PROFILE}
      >
        {readOnly ? (
          <AdminNote
            role="note"
            action={<Button onClick={props.onDuplicate}>{t("admin.colours.duplicate")}</Button>}
          >
            {t("admin.colours.standardNote")}
          </AdminNote>
        ) : (
          <p className="text-[13px] text-text-3">{t("admin.colours.editorHint")}</p>
        )}
        {shown.map((property) => (
          <PropertySection
            key={property.key}
            property={property}
            colours={draft[property.key] ?? {}}
            // Standard colours the departments by their rows on the map (one per value stream), so
            // the page names no colour of its own for them (#424).
            defaults={
              property.key === PROCESS_MAP_DEPARTMENT_PROPERTY
                ? {}
                : standardColours(property.key, property.values)
            }
            readOnly={readOnly}
            // What is clicked while the save runs would be neither in it nor known as one's own afterwards.
            isBusy={update.isPending}
            onChange={(value, colour) => edit(withColour(draft, property.key, value, colour))}
            onReset={() => edit(withoutProperty(draft, property.key))}
          />
        ))}
      </Panel>
      {since !== undefined && (
        <ColoursChanged all={since} properties={properties} hasMore={since.length > MOST_NAMED} />
      )}
      {!readOnly && (
        // The process editor's save bar, beside the panel: the panel's `overflow-hidden`
        // would keep it from sticking to the bottom of the window while there is a draft.
        <section
          aria-label={t("admin.colours.saveBar")}
          data-colour-save-bar={changed ? "changed" : "clean"}
          className={cn(
            "flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-border bg-surface py-2.5 pr-3 pl-4",
            changed && "sticky bottom-4 z-10 shadow-[0_8px_24px_var(--c4v-shadow)]",
          )}
        >
          {changed ? (
            <>
              <span aria-hidden="true" className="text-text-2">
                ●
              </span>
              <b className="text-[13px]">{t("admin.colours.notSaved")}</b>
            </>
          ) : (
            <span className="text-[13px] text-text-3">{t("admin.colours.clean")}</span>
          )}
          {/* Nobody knew whether it came in, and what was loaded again says that it did. */}
          {problem !== undefined && (changed || problem !== "unknown") && (
            <p role="alert" className="text-error-text text-sm">
              {t(
                problem === "gone"
                  ? "admin.colours.gone"
                  : problem === "taken"
                    ? "admin.colours.nameTaken"
                    : whySaveFailed(update.error, "admin.errors.failed"),
              )}
            </p>
          )}
          <span className="flex-1" />
          <Button disabled={!changed || update.isPending} onClick={props.onDiscard}>
            {t("admin.colours.discard")}
          </Button>
          <Button
            variant="primary"
            disabled={!changed || update.isPending || isPaused}
            onClick={save}
          >
            {t("admin.colours.save")}
          </Button>
        </section>
      )}
    </>
  );
}

const MOST_NAMED = 10;

/** Which colours another admin has changed since, of those that were changed here. */
function ColoursChanged(props: {
  readonly all: readonly ColourClash[];
  readonly properties: readonly ColourProperty[];
  readonly hasMore: boolean;
}) {
  const { t } = useTranslation();
  const nameOf = usePropertyName();
  const labelOf = useValueLabel();
  const said = (colour: PaletteColour | undefined) =>
    t(colour === undefined ? "admin.colours.useStandard" : `admin.colours.palette.${colour}`);
  return (
    <ChangedNote isInPage title={t("admin.colours.notSaved")} refusal={props.all}>
      <Changes
        all={props.all.slice(0, MOST_NAMED).map(({ name, before, now }) => {
          const [key, value] = colourOfName(name);
          const facet = props.properties
            .find((property) => property.key === key)
            ?.values.find((one) => one.value === value);
          const label = facet === undefined ? value : labelOf(facet.label);
          return { what: `${nameOf(key)}, ${label}`, before: said(before), now: said(now) };
        })}
      >
        {props.hasMore &&
          `${t("admin.colours.moreChanged", { count: props.all.length - MOST_NAMED })} `}
        {t("knowledge.since.saveAgain")}
      </Changes>
    </ChangedNote>
  );
}

function usePropertyName() {
  const { t } = useTranslation();
  const pt = usePlainT();
  return (key: string) =>
    key === DATA_MODEL_COLOR_PROPERTY
      ? t("admin.colours.dataModel")
      : key === PROCESS_MAP_DEPARTMENT_PROPERTY
        ? t("admin.colours.processDepartment")
        : key === "review_status"
          ? t("admin.colours.reviewStatus")
          : enumLabel(pt, "wellKnownProperty", key);
}

function useValueLabel() {
  const pt = usePlainT();
  return (text: ViewLabel) => ("text" in text ? text.text : pt(text.key, text.params));
}

/** One property: its name, „Zurücksetzen“, and a row per value. */
function PropertySection(props: {
  readonly property: ColourProperty;
  readonly colours: Readonly<Record<string, string>>;
  /**
   * Standard's default colours of the property (`standardColours`; the systems': their kinds').
   */
  readonly defaults: Readonly<Record<string, string>>;
  readonly readOnly: boolean;
  readonly isBusy: boolean;
  readonly onChange: (value: string, colour: PaletteColour | undefined) => void;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = usePropertyName();
  const label = useValueLabel();
  const headingId = useId();
  const { property } = props;
  return (
    <section aria-labelledby={headingId} data-colour-property={property.key}>
      <div className="mb-2 flex flex-wrap items-baseline gap-3">
        <h3 id={headingId} className="font-semibold text-sm">
          {nameOf(property.key)}
        </h3>
        {!props.readOnly && (
          <button
            type="button"
            className={TEXT_BUTTON}
            disabled={props.isBusy || Object.keys(props.colours).length === 0}
            onClick={props.onReset}
          >
            {t("admin.colours.reset")}
          </button>
        )}
      </div>
      {property.values.length === 0 ? (
        <p className="text-[13px] text-text-3">{t("admin.colours.noValues")}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {property.values.map((facet) => (
            <ValueRow
              key={facet.value}
              facet={facet}
              name={label(facet.label)}
              colour={colourOf(props.colours, facet.value)}
              fallback={colourOf(props.defaults, facet.value)}
              readOnly={props.readOnly}
              isBusy={props.isBusy}
              onChange={(colour) => props.onChange(facet.value ?? "", colour)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function colourOf(
  colours: Readonly<Record<string, string>>,
  value: string | undefined,
): PaletteColour | undefined {
  if (value === undefined || !Object.hasOwn(colours, value)) return undefined;
  const colour = colours[value];
  return (PALETTE_COLOURS as readonly string[]).includes(colour ?? "")
    ? (colour as PaletteColour)
    : undefined;
}

const SWATCH = "inline-flex h-7 items-center rounded-md";
const CHECKED =
  "peer-checked:ring-2 peer-checked:ring-accent peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-4";

/**
 * One value: a sample of its look (the card's tint with the value's text), then „Standard“ and the
 * ten palette colours as radio buttons, each named by its colour. The look is the profile's
 * colour, else Standard's default (`fallback`), else the Standard tile look; „Standard“ (the
 * built-in profile, read-only) checks its default colour, a saved profile without its own colour
 * checks „Standard“, named with the default it falls back to.
 */
function ValueRow(props: {
  readonly facet: ViewPropertyFacet;
  readonly name: string;
  /** The profile's own colour of the value. */
  readonly colour: PaletteColour | undefined;
  /** Standard's default colour of the value. */
  readonly fallback: PaletteColour | undefined;
  readonly readOnly: boolean;
  readonly isBusy: boolean;
  readonly onChange: (colour: PaletteColour | undefined) => void;
}) {
  const { t } = useTranslation();
  const group = useId();
  const shown = props.colour ?? props.fallback;
  // „Standard“ itself has nothing of its own: its default colour is the one it draws.
  const colour = props.readOnly ? shown : props.colour;
  const option = (value: PaletteColour | undefined) => {
    const label =
      value !== undefined
        ? t(`admin.colours.palette.${value}`)
        : props.fallback === undefined || props.readOnly
          ? t("admin.colours.useStandard")
          : t("admin.colours.useStandardColour", {
              colour: t(`admin.colours.palette.${props.fallback}`),
            });
    return (
      <label
        key={value ?? "standard"}
        className={cn("relative inline-flex", props.readOnly ? "cursor-default" : "cursor-pointer")}
        title={label}
      >
        <input
          type="radio"
          name={group}
          value={value ?? "standard"}
          checked={colour === value}
          disabled={props.readOnly || props.isBusy}
          onChange={() => props.onChange(value)}
          aria-label={label}
          className="peer sr-only"
        />
        {value === undefined ? (
          <span
            aria-hidden="true"
            className={cn(
              SWATCH,
              "border border-border-control bg-surface px-2 text-text-2 text-xs",
              CHECKED,
            )}
          >
            {t("admin.colours.useStandard")}
          </span>
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              SWATCH,
              "w-7 border border-solid",
              PALETTE_CLASSES[value].fill,
              PALETTE_CLASSES[value].border,
              CHECKED,
            )}
          />
        )}
      </label>
    );
  };
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 py-1"
      data-colour-value={props.facet.value}
      data-palette={shown}
      data-own-colour={props.colour}
    >
      <span
        id={`${group}-label`}
        className={cn(
          "inline-flex min-h-7 w-60 min-w-0 items-center truncate rounded-md px-2.5 text-[13px]",
          propertySwatchClass(props.facet, shown),
          propertyTextClass(shown),
        )}
        title={props.name}
      >
        {props.name}
      </span>
      <span
        role="radiogroup"
        aria-labelledby={`${group}-label`}
        className="flex flex-wrap items-center gap-2"
      >
        {option(undefined)}
        {PALETTE_COLOURS.map((value) => option(value))}
      </span>
    </li>
  );
}
