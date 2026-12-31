/**
 * Reads a site on the internet into a source (#662). First a look: what the site says about being read, how many pages it has and how long that takes. Only then can
 * somebody start; the reading goes on in the background.
 */
import {
  type KnowledgeSiteClosed,
  type KnowledgeSiteLooked,
  type KnowledgeSource,
  knowledgeHostOf,
  type MediaWikiChoice,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DialogAnswer,
  DialogNote,
  DialogSection,
  LONG_DIALOG,
  LONG_DIALOG_BODY,
} from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { cn } from "../../lib/utils";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { languageName } from "./language-name";
import { articlesOf, type ByInterface, MediaWikiChoices, usualChoice } from "./media-wiki-choice";
import { siteLookQuery, useSiteWrites } from "./site-data";

export function SiteDialog(props: {
  readonly source: KnowledgeSource;
  readonly hosts: readonly string[];
  /** So many pages a source can hold here. */
  readonly mostPages: number;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { source, hosts } = props;
  const { look, start } = useSiteWrites(source.id);
  const [address, setAddress] = useState("");
  const [pictures, setPictures] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Of a MediaWiki; until somebody changes it, what the wiki counts as its content. */
  const [chosen, setChosen] = useState<MediaWikiChoice>();
  const asked = look.data;
  const { data = asked, isError } = useQuery({
    ...siteLookQuery(source.id, asked?.id ?? ""),
    enabled: asked !== undefined,
  });
  const names = hosts.map((host) => host.replace(/:443$/, "")).join(", ");
  const isLooking = look.isPending || data?.status === "waiting";
  const busy = isLooking || start.isPending;
  const looked = data?.looked ?? undefined;
  const wiki = looked?.mediaWiki?.way === "interface" ? looked.mediaWiki : undefined;
  const choice = wiki === undefined ? undefined : (chosen ?? usualChoice(wiki));

  const ask = () => {
    const text = address.trim();
    const isAllowed =
      URL.canParse(text) && hosts.includes(knowledgeHostOf(new URL(text)) ?? "none");
    if (!isAllowed || new URL(text).search !== "") {
      setProblem(
        t(isAllowed ? "knowledge.site.noQuery" : "knowledge.site.notAllowed", { hosts: names }),
      );
      document.getElementById(id)?.focus();
      return;
    }
    setProblem(undefined);
    look.mutate({ start: text, pictures });
  };
  /** Another address, or another wish about pictures, needs another look. */
  const change = (work: () => void) => {
    work();
    setProblem(undefined);
    setChosen(undefined);
    look.reset();
    start.reset();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !start.isPending && props.onClose()}>
      <DialogContent className={cn(LONG_DIALOG, "w-[640px]")}>
        <div className={cn(LONG_DIALOG_BODY, "flex flex-col gap-4 px-[18px] py-4")}>
          <div>
            <DialogTitle>{t("knowledge.site.title", { name: source.name })}</DialogTitle>
            <DialogDescription>{t("knowledge.site.help")}</DialogDescription>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>
              {t("knowledge.site.address")}
            </label>
            <input
              id={id}
              type="url"
              value={address}
              disabled={busy}
              spellCheck={false}
              placeholder={`https://${names.split(", ")[0]}/`}
              aria-invalid={problem !== undefined}
              aria-describedby={problem === undefined ? `${id}-help` : `${id}-error ${id}-help`}
              onChange={(event) => {
                const { value } = event.currentTarget;
                change(() => setAddress(value));
              }}
              className={fieldClass(problem, "min-h-10 px-3")}
            />
            <FieldError id={`${id}-error`} text={problem} />
            <p id={`${id}-help`} className="m-0 text-[13px] text-text-3">
              {t("knowledge.site.addressHelp", { hosts: names })}
            </p>
          </div>
          <div>
            <label className="flex min-h-10 items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={pictures}
                disabled={busy}
                aria-describedby={`${id}-pictures`}
                onChange={(event) => {
                  const { checked } = event.currentTarget;
                  change(() => setPictures(checked));
                }}
              />
              {t("knowledge.site.pictures")}
            </label>
            <p id={`${id}-pictures`} className="m-0 text-[13px] text-text-3">
              {t("knowledge.site.picturesHelp")}
            </p>
          </div>
          <div aria-live="polite" className="flex flex-col gap-3">
            {isLooking && <p className="m-0 text-[13px]">{t("knowledge.site.looking")}</p>}
            {(look.isError || isError) && (
              <DialogNote role="alert">{t(problemOf(look.error))}</DialogNote>
            )}
            {data?.status === "failed" && (
              <DialogNote role="alert">{t("knowledge.site.lookFailed")}</DialogNote>
            )}
            {data?.closed != null && <SiteClosedNote closed={data.closed} />}
            {looked !== undefined && wiki !== undefined && choice !== undefined && (
              <MediaWikiChoices
                looked={wiki}
                choice={choice}
                pictures={data?.pictures === true}
                sourceLanguage={source.details?.language ?? null}
                disabled={start.isPending}
                onChange={setChosen}
              />
            )}
            {looked !== undefined && (
              <Looked
                looked={looked}
                choice={choice}
                pictures={data?.pictures === true}
                mostPages={props.mostPages}
              />
            )}
          </div>
        </div>
        {start.isError && (
          <DialogAnswer>
            <DialogNote role="alert">{t(problemOf(start.error))}</DialogNote>
          </DialogAnswer>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={start.isPending}>
            {t("knowledge.cancel")}
          </Button>
          {data !== undefined && looked !== undefined && !looked.onlyQueries ? (
            <Button
              variant="primary"
              disabled={busy || choice?.nameSpaces.length === 0}
              onClick={() =>
                start.mutate(
                  { look: data.id, ...(choice === undefined ? {} : { mediaWiki: choice }) },
                  { onSuccess: props.onClose },
                )
              }
            >
              {t("knowledge.site.start")}
            </Button>
          ) : (
            <Button variant="primary" onClick={ask} disabled={busy}>
              {t("knowledge.site.look")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What went wrong here and not at the site. */
export function problemOf(error: Error | null) {
  if (isOutcomeUnknown(error)) return "shell.unknown.page" as const;
  const code = error instanceof ApiRequestError ? error.code : undefined;
  switch (code) {
    case "knowledge_site_busy":
      return "knowledge.site.error.busy" as const;
    case "knowledge_no_container":
      return "knowledge.site.error.container" as const;
    case "knowledge_host_not_allowed":
      return "knowledge.site.error.host" as const;
    case "knowledge_state_open":
      return "knowledge.site.error.open" as const;
    case "conflict":
      return "knowledge.site.error.old" as const;
    default:
      return "knowledge.site.error.other" as const;
  }
}

function Looked(props: {
  readonly looked: KnowledgeSiteLooked;
  readonly choice: MediaWikiChoice | undefined;
  readonly pictures: boolean;
  readonly mostPages: number;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { looked, choice, mostPages } = props;
  if (looked.onlyQueries)
    return (
      <DialogNote role="alert">
        {t("knowledge.site.onlyQueries")} {t("knowledge.site.zip")}
      </DialogNote>
    );
  const number = new Intl.NumberFormat(locale);
  const { pause, mediaWiki } = looked;
  const wiki = mediaWiki?.way === "interface" && choice !== undefined ? mediaWiki : undefined;
  const chosen = wiki && choice ? articlesOf(wiki, choice) : undefined;
  // Not a single one before the time was over says nothing.
  const pages = chosen === 0 && wiki?.isWhole === false ? null : (chosen ?? looked.pages);
  const atLeast = (seconds: number) =>
    t("knowledge.site.timeAtLeast", { duration: duration(t, seconds) });
  return (
    <DialogSection title={t("knowledge.site.found", { title: looked.title })}>
      <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        <dt className="text-text-muted">{t("knowledge.site.pages")}</dt>
        <dd className="m-0">
          {pages === null
            ? t("knowledge.site.pagesUnknown")
            : t(pagesText(wiki), { count: pages, number: number.format(pages) })}
        </dd>
        <dt className="text-text-muted">{t("knowledge.site.time")}</dt>
        <dd className="m-0">
          {pages === null
            ? t("knowledge.site.timeUnknown", {
                count: pause,
                pause: number.format(pause),
                pages: number.format(1000),
                duration: duration(t, 1000 * pause),
              })
            : atLeast(pages * pause)}
          {props.pictures && ` ${t("knowledge.site.timePictures")}`}
        </dd>
        <dt className="text-text-muted">{t("knowledge.site.rules")}</dt>
        <dd className="m-0">
          {t("knowledge.site.allowed", { count: pause, number: number.format(pause) })}
        </dd>
        <dt className="text-text-muted">{t("knowledge.site.licence")}</dt>
        <dd className="m-0 break-words">
          {licenceText(looked) ?? t("knowledge.site.licenceNone")}
        </dd>
        <dt className="text-text-muted">{t("knowledge.site.way")}</dt>
        <dd className="m-0">
          {t(wiki === undefined ? "knowledge.site.wayPages" : "knowledge.site.wayInterface")}
          {mediaWiki?.way === "pages" &&
            mediaWiki.articles !== null &&
            `. ${
              mediaWiki.language === null
                ? t("knowledge.site.wikiPages")
                : t("knowledge.site.wikiPagesIn", {
                    language: languageName(mediaWiki.language, locale),
                  })
            }`}
        </dd>
      </dl>
      {pages !== null && pages > mostPages && (
        <DialogNote>
          {t(wiki === undefined ? "knowledge.site.tooMany" : "knowledge.site.tooManyArticles", {
            most: number.format(mostPages),
          })}
        </DialogNote>
      )}
      {props.pictures && mediaWiki?.way === "pages" && (
        <DialogNote>{t("knowledge.site.picturesUnknown")}</DialogNote>
      )}
      {props.pictures && looked.pictureHosts.length > 0 && (
        <DialogNote>
          {t("knowledge.site.pictureHosts", { hosts: looked.pictureHosts.join(", ") })}
        </DialogNote>
      )}
      {!looked.reservations && <DialogNote>{t("knowledge.site.reservationsUnknown")}</DialogNote>}
      <p className="m-0 text-[13px]">{t("knowledge.site.background")}</p>
    </DialogSection>
  );
}

const pagesText = (wiki: ByInterface | undefined) => {
  if (wiki === undefined) return "knowledge.site.pagesAbout" as const;
  return wiki.isWhole
    ? ("knowledge.site.articles" as const)
    : ("knowledge.site.articlesLeast" as const);
};

/** What the site says about its rights: a MediaWiki over its interface, any other on its page. */
function licenceText({ mediaWiki, licences }: KnowledgeSiteLooked): string | undefined {
  const said = mediaWiki?.way === "interface" ? mediaWiki.licence : null;
  const all = said === null ? licences : [said.name, said.address].filter((one) => one !== null);
  return all.length === 0 ? undefined : all.join(", ");
}

/** In words, rounded up: a site may be slower than its pauses, so this is always the least. */
export function duration(t: TFunction, seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes <= 90
    ? t("knowledge.site.minutes", { count: minutes })
    : t("knowledge.site.hours", { count: Math.ceil(minutes / 60) });
}

/** Why a site is not read, or not any more. There is no way around it in here, so the other way is named. */
export function SiteClosedNote({ closed }: { readonly closed: KnowledgeSiteClosed }) {
  const { t } = useTranslation();
  const failure =
    closed.failure !== undefined && closed.failure in FAILURES
      ? FAILURES[closed.failure as keyof typeof FAILURES]
      : undefined;
  return (
    <DialogNote role="alert">
      {t(failure ?? `knowledge.site.closed.${closed.closed}`)}
      {ANOTHER_WAY.has(closed.closed) && ` ${t("knowledge.site.zip")}`}
    </DialogNote>
  );
}

/** What somebody can do something about; everything else is an error of the site or of the line. */
const FAILURES = {
  host: "knowledge.site.failure.host",
  name: "knowledge.site.failure.name",
  "not-public": "knowledge.site.failure.notPublic",
  proxy: "knowledge.site.failure.proxy",
  certificate: "knowledge.site.failure.certificate",
} as const;

const ANOTHER_WAY: ReadonlySet<string> = new Set(["robots", "reserved", "bot-check", "too-slow"]);
