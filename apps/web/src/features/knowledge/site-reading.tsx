/** Reading a site into a source, on its card (#662): the way to start it, and how far it is. */
import type { KnowledgeSource } from "@c4visual/api-contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { KNOWLEDGE_KEY } from "./knowledge-data";
import { siteQuery, useSiteWrites } from "./site-data";
import { duration, problemOf, SiteClosedNote, SiteDialog } from "./site-dialog";

/** „Seiten aus dem Internet lesen“, or why that is not possible here. Without the container the sentence below the list says it. */
export function ReadSite({ source }: { readonly source: KnowledgeSource }) {
  const { t } = useTranslation();
  const { data } = useQuery(siteQuery(source.id));
  const [isOpen, setOpen] = useState(false);
  if (data === undefined || !data.container) return null;
  if (data.hosts.length === 0)
    return <p className="m-0 mt-2 text-[13px] text-text-3">{t("knowledge.site.noHosts")}</p>;
  return (
    <div className="mt-2">
      <Button
        className="min-h-9"
        aria-label={t("knowledge.site.readNamed", { name: source.name })}
        onClick={() => setOpen(true)}
      >
        {t("knowledge.site.read")}
      </Button>
      {isOpen && (
        <SiteDialog
          source={source}
          hosts={data.hosts}
          mostPages={data.mostPages}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** How far the reading is that fills the prepared state. */
export function SiteProgress({ source }: { readonly source: KnowledgeSource }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const client = useQueryClient();
  const { data, dataUpdatedAt } = useQuery(siteQuery(source.id));
  const progress = data?.progress ?? undefined;
  const wasReading = useRef(false);
  const isReading = progress?.status === "reading";
  // The numbers of the state go along, and with the end of the reading the whole card is another one.
  useEffect(() => {
    if (dataUpdatedAt === 0) return;
    if (isReading)
      void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "state", source.id] });
    else if (wasReading.current)
      for (const part of ["list", "updates"])
        void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, part] });
    wasReading.current = isReading;
  }, [client, dataUpdatedAt, isReading, source.id]);
  if (progress === undefined) return null;
  const { left, questions, start, closed, byPerson, pause } = progress;
  const number = new Intl.NumberFormat(locale);
  return (
    <div data-knowledge-site={progress.status}>
      <p className="m-0 mt-1 break-words">
        {isReading
          ? t("knowledge.site.reading", { start })
          : t(byPerson ? "knowledge.site.paused" : "knowledge.site.stopped", { start })}{" "}
        {t("knowledge.site.left", { count: left, number: number.format(left) })}
        {isReading &&
          questions > 0 &&
          ` ${t("knowledge.site.timeLeft", { duration: duration(t, questions * pause) })}`}
        {isReading && ` ${t("knowledge.site.goesOn")}`}
      </p>
      {closed !== null && (
        <div className="mt-2 rounded-md border border-border">
          <SiteClosedNote closed={closed} />
          {/* It is no way around what the site says. */}
          <p className="m-0 px-3 pb-2.5">{t("knowledge.site.asksAgain")}</p>
        </div>
      )}
    </div>
  );
}

/** Stops the reading or lets it go on. */
export function SiteButton({ source }: { readonly source: KnowledgeSource }) {
  const { t } = useTranslation();
  const { data } = useQuery(siteQuery(source.id));
  const { pause, goOn } = useSiteWrites(source.id);
  const progress = data?.progress ?? undefined;
  if (progress === undefined) return null;
  const isReading = progress.status === "reading";
  const error = pause.error ?? goOn.error;
  return (
    <>
      <Button
        className="min-h-9"
        disabled={pause.isPending || goOn.isPending || (!isReading && data?.container !== true)}
        onClick={() => {
          pause.reset();
          goOn.reset();
          (isReading ? pause : goOn).mutate();
        }}
      >
        {t(
          isReading
            ? "knowledge.site.pause"
            : progress.closed === null
              ? "knowledge.site.continue"
              : "knowledge.site.tryAgain",
        )}
      </Button>
      {error !== null && (
        <DialogNote role="alert" className="order-last basis-full">
          {t(problemOf(error))}
        </DialogNote>
      )}
    </>
  );
}
