/**
 * „Fassungen“ on a document's page (#570): each version of the text with its day, who stands behind it and who wrote it; two of
 * them compared; and an earlier one proposed again, through the same dialog as a text somebody wrote.
 */
import type { DocumentVersion } from "@c4visual/api-contract";
import type { ModelDocument } from "@c4visual/model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { refQueryKey, useSession } from "../../lib/api";
import { fullTime } from "../../lib/relative-time";
import type { Compiled } from "../views/compiled";
import { usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { approvesDocuments, useDocumentAccess } from "./document-access";
import { writerNote } from "./document-approval";
import { documentTextQuery, documentVersionsQuery } from "./queries";
import { TextDifference } from "./text-difference-view";

// With the forms' preview behind it: loaded when somebody proposes a version again.
const SaveDocumentDialog = lazy(() =>
  import("../document-editor/save-dialog").then((module) => ({
    default: module.SaveDocumentDialog,
  })),
);

/** Versions listed at first; the rest on demand. */
const SHOWN = 5;

export function DocumentVersions(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly compiled: Compiled;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const plain = usePlainT();
  const headingId = useId();
  const { currentRef, document } = props;
  const queryClient = useQueryClient();
  const [all, setAll] = useState(false);
  /** The versions as they were when the dialog opened: one that comes in meanwhile must not move the chosen ones. */
  const [comparing, setComparing] = useState<{
    readonly start: number;
    readonly versions: readonly DocumentVersion[];
  }>();
  const [changed, setChanged] = useState(false);
  const versions = useQuery(documentVersionsQuery(currentRef, document.key));
  if (versions.isPending) return null;
  const list = versions.data?.versions ?? [];
  let body: ReactNode;
  if (versions.data === undefined) {
    body = (
      <p role="alert" className="text-text-3">
        {t("documents.versions.failed")}
      </p>
    );
  } else if (list.length === 0) return null;
  else {
    body = (
      <>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {list.slice(0, all ? undefined : SHOWN).map((version, index) => {
            const { approval } = version;
            // With the time: a text is often corrected twice on one day.
            const date = fullTime(new Date(version.at), locale);
            return (
              <li key={version.commit} className="space-y-0.5" data-version={version.commit}>
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {date}
                  {index === 0 && <Chip>{t("documents.versions.current")}</Chip>}
                  {version.aiDraft === true && <Chip>{t("documents.aiDraft.mark")}</Chip>}
                </p>
                <p className="text-text-2">
                  {approval !== null
                    ? writerNote(plain, approval, locale)
                    : version.author === null
                      ? t("documents.versions.unknown")
                      : // Nobody has let it in yet: the commit's author is the one who wrote it.
                        `${t("documents.approval.none")}. ${t("documents.approval.writtenBy", {
                          writer: version.author,
                        })}`}
                </p>
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setChanged(false);
                      setComparing({ start: index, versions: list });
                    }}
                    aria-label={t("documents.versions.compareWith", { date })}
                    aria-haspopup="dialog"
                    className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
                  >
                    {t("documents.versions.compare")}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {!all && list.length > SHOWN && (
          <Button onClick={() => setAll(true)}>
            {t("documents.versions.more", { count: list.length })}
          </Button>
        )}
        {(all || list.length <= SHOWN) && versions.data.complete === false && (
          <p className="text-text-muted">{t("documents.versions.incomplete")}</p>
        )}
      </>
    );
  }
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px] text-[13px] print:hidden"
    >
      <h2 id={headingId} className="font-semibold text-base">
        {t("documents.versions.title")}
      </h2>
      {changed && <p role="alert">{t("documents.write.changed.label")}</p>}
      {body}
      {comparing !== undefined && (
        <VersionsDialog
          {...props}
          {...comparing}
          onChanged={() => {
            setChanged(true);
            setComparing(undefined);
            void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
          }}
          onClose={() => setComparing(undefined)}
        />
      )}
    </section>
  );
}

function VersionsDialog(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly compiled: Compiled;
  /** Newest first. */
  readonly versions: readonly DocumentVersion[];
  /** The one compared with the current text at first. */
  readonly start: number;
  /** Somebody changed the text while an earlier one was to take its place. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, document, versions } = props;
  const [older, setOlder] = useState(props.start);
  const [newer, setNewer] = useState(0);
  const [again, setAgain] = useState(false);
  const session = useSession().data;
  const { access } = useDocumentAccess(currentRef);
  const place = document.department ?? "catalog";
  const modes = access(place);
  const date = (index: number) => {
    const at = versions[index]?.at;
    return at === undefined ? "" : fullTime(new Date(at), locale);
  };
  const nameOf = (index: number) => {
    const version = versions[index];
    const person = version?.approval?.person ?? version?.author;
    return person == null
      ? date(index)
      : t("documents.versions.dialog.option", { date: date(index), person });
  };
  const old = useVersionText(document, versions[older]);
  const now = useVersionText(document, versions[newer]);
  const current = useVersionText(document, versions[0]);
  const text = old.data?.text;
  const base = current.data?.text;
  const lost = (old.data?.pictures ?? []).filter(({ state }) => state !== "stored").length;
  if (again && modes !== undefined && text != null && base != null) {
    return (
      <Suspense fallback={null}>
        <SaveDocumentDialog
          currentRef={currentRef}
          compiled={props.compiled}
          change={{
            name: document.name,
            document: document.key,
            operations: [],
            text: { path: document.file ?? "", content: text },
            base,
            summary: t("documents.versions.ofText", { name: document.name, date: date(older) }),
            note: lost === 0 ? undefined : t("documents.versions.lostPictures", { count: lost }),
          }}
          modes={modes}
          approves={approvesDocuments(place, modes, session?.departments)}
          writer={session}
          onChanged={props.onChanged}
          onSaved={() => {}}
          onClose={(submitted) => (submitted === undefined ? setAgain(false) : props.onClose())}
        />
      </Suspense>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-108px)] w-[900px] max-w-[calc(100vw-32px)] flex-col">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("documents.versions.dialog.title")}</DialogTitle>
          <DialogDescription className="mt-1">
            {t("documents.versions.dialog.help")}
          </DialogDescription>
        </div>
        <div className="flex flex-wrap gap-4 border-border border-b px-[18px] py-3">
          <VersionSelect
            label={t("documents.versions.dialog.older")}
            value={older}
            // Every one but the newest, and always older than the other.
            places={versions.map((_, index) => index).filter((index) => index > newer)}
            nameOf={nameOf}
            onChange={setOlder}
          />
          <VersionSelect
            label={t("documents.versions.dialog.newer")}
            value={newer}
            places={versions.map((_, index) => index).filter((index) => index < older)}
            nameOf={nameOf}
            onChange={setNewer}
          />
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: it scrolls, and by keyboard only when it can have the focus */}
        <div
          role="group"
          aria-label={t("documents.versions.dialog.title")}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto p-[18px]"
        >
          {old.isPending || now.isPending ? (
            <p role="status" className="text-sm text-text-muted">
              {t("documents.text.loading")}
            </p>
          ) : old.data?.text == null || now.data?.text == null ? (
            <p role="alert" className="text-sm text-text-3">
              {t("documents.versions.dialog.failed")}
            </p>
          ) : (
            <TextDifference
              key={`${older} ${newer}`}
              before={{ title: nameOf(older), text: old.data.text, pictures: old.data.pictures }}
              after={{ title: nameOf(newer), text: now.data.text, pictures: now.data.pictures }}
            />
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("documents.versions.dialog.close")}</Button>
          {modes !== undefined && text != null && base != null && text !== base && (
            <Button variant="primary" onClick={() => setAgain(true)}>
              {t("documents.versions.dialog.again")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The text of a version, under the key the document had then. */
function useVersionText(document: ModelDocument, version: DocumentVersion | undefined) {
  return useQuery({
    ...documentTextQuery(version?.commit ?? "", version?.document ?? document.key),
    enabled: version !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

function VersionSelect(props: {
  readonly label: string;
  readonly value: number;
  readonly places: readonly number[];
  readonly nameOf: (index: number) => string;
  readonly onChange: (index: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-medium text-[13px]">
        {props.label}
      </label>
      <select
        id={id}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.currentTarget.value))}
        className="box-border min-h-10 max-w-full rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text"
      >
        {props.places.map((index) => (
          <option key={index} value={index}>
            {props.nameOf(index)}
          </option>
        ))}
      </select>
    </div>
  );
}
