import type { AreaState } from "@c4visual/api-contract";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { aiSettingsQuery } from "./ai-settings-query";
import { areasQuery, useSwitchArea } from "./areas-query";
import { knowledgeContainerQuery, knowledgeStateLabel } from "./knowledge-query";
import { mailStatusQuery } from "./mail-query";
import { mirrorStatusQuery } from "./mirror-query";

/**
 * `/admin/areas`, Administration · Funktionen (ADR-0055): which areas the company uses, and where the switches are that exist already. Switching off asks first and
 * says how much there is; switching on does not ask.
 */
export function AreasPage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const areas = useQuery({ ...areasQuery, enabled: isAdmin });
  const change = useSwitchArea();
  const [asked, setAsked] = useState<AreaState>();
  const isRefused = isForbidden(areas.error) || isForbidden(change.error);
  useReloadSessionWhenForbidden(isRefused);
  const switched = change.isSuccess && !change.isPending ? change.variables : undefined;
  return (
    <AdminPage
      title={t("admin.areas.title")}
      subtitle={t("admin.areas.subtitle")}
      forbidden={isRefused}
    >
      <AdminNote role="note">
        <Trans i18nKey="admin.areas.note" components={{ b: <b className="text-text" /> }} />
      </AdminNote>
      <Panel title={t("admin.areas.panel")} hint={t("admin.areas.panelHint")}>
        {areas.data !== undefined ? (
          <ul className="m-0 list-none p-0">
            {areas.data.areas.map((state) => (
              <AreaRow
                key={state.area}
                state={state}
                isPending={change.isPending && change.variables.area === state.area}
                onSwitch={() => {
                  if (change.isPending) return;
                  change.reset();
                  if (state.on) setAsked(state);
                  else change.mutate({ area: state.area, on: true });
                }}
              />
            ))}
          </ul>
        ) : areas.isError ? (
          <div className="flex flex-col items-start gap-3 p-[18px]">
            <p role="alert" className="text-sm">
              {t("admin.aiSettings.loadError")}
            </p>
            <Button onClick={() => void areas.refetch()}>{t("admin.aiSettings.retry")}</Button>
          </div>
        ) : (
          <PanelMessage>{t("admin.aiSettings.loading")}</PanelMessage>
        )}
        {change.isError && asked === undefined && (
          <div className="px-[18px] pb-4">
            <DialogNote role="alert">
              {t(orUnknown(change.error, "admin.errors.failed", "list"))}
            </DialogNote>
          </div>
        )}
        <p role="status" className="sr-only">
          {switched !== undefined &&
            t(switched.on ? "admin.areas.isOn" : "admin.areas.isOff", {
              area: t(`areas.names.${switched.area}`),
            })}
        </p>
      </Panel>
      <AdminNote role="note">
        <Trans i18nKey="admin.areas.core" components={{ b: <b className="text-text" /> }} />
      </AdminNote>
      {isAdmin && !isRefused && <Elsewhere />}
      <Dialog
        open={asked !== undefined}
        onOpenChange={(open) => {
          if (!open && !change.isPending) setAsked(undefined);
        }}
      >
        <DialogContent className="w-[520px]">
          {asked !== undefined && (
            <SwitchOffQuestion
              state={asked}
              isPending={change.isPending}
              error={change.error}
              onCancel={() => setAsked(undefined)}
              onConfirm={() =>
                change.mutate(
                  { area: asked.area, on: false },
                  { onSuccess: () => setAsked(undefined) },
                )
              }
            />
          )}
        </DialogContent>
      </Dialog>
    </AdminPage>
  );
}

/** „2 Wertströme, 14 Abschnitte“; empty while nobody knows, or when there is nothing. */
function countsText(t: TFunction, locale: string, { counts }: AreaState): string {
  const number = new Intl.NumberFormat(locale);
  return Object.entries(counts ?? {})
    .filter(([, count]) => count > 0)
    .map(([name, count]) =>
      t(`admin.areas.counts.${name as keyof NonNullable<AreaState["counts"]>}`, {
        count,
        number: number.format(count),
      }),
    )
    .join(", ");
}

function AreaRow(props: {
  readonly state: AreaState;
  readonly isPending: boolean;
  readonly onSwitch: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { area, on } = props.state;
  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1.5 border-border border-b px-[18px] py-3.5 last:border-b-0 md:grid-cols-[minmax(0,1fr)_210px_auto]"
      data-area={area}
    >
      <div className="min-w-0">
        <h3 id={`${id}-name`} className="m-0 font-semibold text-[14.5px]">
          {t(`areas.names.${area}`)}
        </h3>
        <div id={`${id}-about`}>
          <p className="m-0 mt-0.5 text-[13.5px] text-text-2">{t(`admin.areas.what.${area}`)}</p>
          <p className="m-0 mt-0.5 text-[13px] text-text-3">
            {t("admin.areas.gone", { parts: t(`admin.areas.parts.${area}`) })}
          </p>
        </div>
      </div>
      <span className="col-start-1 text-[13px] text-text-3 md:col-start-auto">
        {countsText(t, locale, props.state)}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-about`}
        aria-busy={props.isPending}
        onClick={props.onSwitch}
        className="col-start-2 row-start-1 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1.5 font-semibold text-[13px] md:col-start-auto md:row-start-auto"
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative h-[23px] w-10 shrink-0 rounded-full border-[1.5px]",
            on ? "border-accent-fill bg-accent-fill" : "border-text-muted bg-surface",
          )}
        >
          <span
            className={cn(
              "absolute top-[2.5px] size-[15px] rounded-full",
              on ? "right-[3px] bg-on-accent" : "left-[3px] bg-text-muted",
            )}
          />
        </span>
        <span aria-hidden="true" className="min-w-7 text-left">
          {t(on ? "admin.areas.on" : "admin.areas.off")}
        </span>
      </button>
    </li>
  );
}

function SwitchOffQuestion(props: {
  readonly state: AreaState;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { state } = props;
  const counts = countsText(t, locale, state);
  const consequences = t(`admin.areas.ask.then.${state.area}`).split("\n");
  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>
          {t("admin.areas.ask.title", { area: t(`areas.names.${state.area}`) })}
        </DialogTitle>
      </div>
      <div className="flex flex-col gap-2 px-[18px] py-4 text-sm text-text-2">
        <DialogDescription>
          {counts === ""
            ? t("admin.areas.ask.nothing")
            : t(`admin.areas.ask.there.${state.area}`, { counts })}
        </DialogDescription>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
          {consequences.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="m-0">{t("admin.areas.ask.back")}</p>
        {props.error !== null && (
          <DialogNote role="alert">{t(orUnknown(props.error, "admin.errors.failed"))}</DialogNote>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={props.isPending} onClick={props.onCancel}>
          {t("admin.areas.ask.cancel")}
        </Button>
        <Button variant="primary" disabled={props.isPending} onClick={props.onConfirm}>
          {t("admin.areas.ask.confirm")}
        </Button>
      </div>
    </>
  );
}

/** Each with its state and the way there; nothing of it gets a second switch. */
function Elsewhere() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const ai = useQuery(aiSettingsQuery);
  const areas = useQuery(areasQuery);
  const mail = useQuery(mailStatusQuery);
  const mirror = useQuery(mirrorStatusQuery);
  const container = useQuery(knowledgeContainerQuery);
  const stateOf = <Data,>(query: UseQueryResult<Data>, text: (data: Data) => string) =>
    query.data !== undefined
      ? text(query.data)
      : t(query.isError ? "admin.areas.elsewhere.unknown" : "admin.areas.elsewhere.loading");
  const isOn = (on: boolean) => t(on ? "admin.areas.on" : "admin.areas.off");
  const rows = [
    {
      name: "ai",
      state: stateOf(ai, ({ availability }) => t(`admin.areas.elsewhere.aiState.${availability}`)),
      to: "/admin/ai-settings",
      tab: "admin.tabs.aiSettings",
    },
    {
      name: "instructions",
      state: stateOf(areas, ({ instructionWarnings }) =>
        instructionWarnings === null
          ? t("admin.areas.elsewhere.unknown")
          : t(`admin.workInstructions.choice.${instructionWarnings}`),
      ),
      to: "/admin/work-instructions",
      tab: "admin.tabs.workInstructions",
    },
    {
      name: "mail",
      state: stateOf(mail, ({ state }) =>
        state === "failing" ? t("admin.mail.state.failing") : isOn(state !== "off"),
      ),
      to: "/admin/mail",
      tab: "admin.tabs.mail",
    },
    {
      name: "mirror",
      state: stateOf(mirror, ({ state }) =>
        state === "failing" ? t("admin.mirror.state.failing") : isOn(state !== "off"),
      ),
      to: "/admin/mirror",
      tab: "admin.tabs.mirror",
    },
    {
      name: "container",
      state: stateOf(container, (status) => {
        const state = t(knowledgeStateLabel(status));
        // Not here: since when says whether it only restarts.
        return status.lastContactAt !== null &&
          !status.awaited &&
          (status.quiet || status.state === "unreachable")
          ? t("admin.areas.elsewhere.lastContact", {
              state,
              at: formatDateTime(locale, status.lastContactAt),
            })
          : state;
      }),
      to: "/admin/knowledge-container",
      tab: "admin.tabs.knowledge",
    },
    {
      name: "meaning",
      // Of the same answer as the line above, so the two never contradict each other.
      state: stateOf(container, (status) =>
        status.awaited && status.meaning === "no-container"
          ? t(knowledgeStateLabel(status))
          : t(`admin.areas.elsewhere.meaningState.${status.meaning}`),
      ),
      to: "/admin/knowledge-container",
      tab: "admin.tabs.knowledge",
    },
  ] as const;
  return (
    <Panel title={t("admin.areas.elsewhere.title")} hint={t("admin.areas.elsewhere.hint")}>
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li
            key={row.name}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-5 border-border border-b px-[18px] py-2.5 text-[13.5px] last:border-b-0 md:grid-cols-[230px_minmax(0,1fr)_auto]"
            data-elsewhere={row.name}
          >
            <span className="font-semibold">{t(`admin.areas.elsewhere.names.${row.name}`)}</span>
            <span className="col-start-1 text-text-3 md:col-start-2">{row.state}</span>
            <Link to={row.to} className="col-start-2 row-start-1 md:col-start-3">
              {t(row.tab)}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
