import {
  type AdminPicture,
  adminPictureUrl,
  PICTURE_LISTS,
  PICTURE_PAGE_SIZE,
  PICTURE_PURPOSES,
  type PicturesResponse,
  pictureUrl,
  UNUSED_PICTURE_DAYS,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { formatDateTime } from "../account/api-tokens";
import { Chip, Kpi, Panel, PanelMessage, Segmented } from "../views/ui/panel";
import { AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  DEFAULT_PICTURE_LIST,
  type PicturesSearch,
  pictureSize,
  picturesQuery,
  textsOf,
  useAllowPicture,
} from "./pictures";
import { RemovePicturesDialog, type RemovePicturesTarget } from "./remove-pictures-dialog";
import { shortHash } from "./short-hash";

/**
 * `/admin/pictures` (ADR-0049 §6): the pictures of documents or of knowledge sources (#660), which lie in the database and not in git. How
 * full the store is, then one of three lists: unused ones (the page opens with it), all, and removed
 * ones. „Endgültig löschen“ removes a picture everywhere and refuses its content from then on, for one
 * that shows personal data; „Seite aufräumen“ removes the unused ones shown. Both ask first and stand in
 * the audit log. Admins only.
 */
export function PicturesPage(props: {
  readonly search: PicturesSearch;
  readonly onSearchChange: (search: PicturesSearch) => void;
}) {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const list = props.search.list ?? DEFAULT_PICTURE_LIST;
  const { purpose } = props.search;
  const texts = textsOf(purpose);
  const query = useQuery({ ...picturesQuery(props.search), enabled: admin });
  const allow = useAllowPicture();
  const forbidden = isForbidden(query.error) || isForbidden(allow.error);
  useReloadSessionWhenForbidden(forbidden);
  const [removing, setRemoving] = useState<RemovePicturesTarget>();
  const [status, setStatus] = useState("");
  const statusLine = useRef<HTMLParagraphElement>(null);

  let body: ReactNode;
  if (query.isPending) {
    body = (
      <Panel>
        <PanelMessage>{t("admin.pictures.loading")}</PanelMessage>
      </Panel>
    );
  } else if (query.isError) {
    body = (
      <Panel>
        <PanelMessage
          action={<Button onClick={() => void query.refetch()}>{t("admin.pictures.retry")}</Button>}
        >
          {t("admin.pictures.loadError")}
        </PanelMessage>
      </Panel>
    );
  } else {
    const { pictures, total, page, store } = query.data;
    body = (
      <>
        <Store store={store} />
        <Panel
          title={t(`admin.pictures.list.${list}`)}
          actions={
            list === "unused" && pictures.length > 0 ? (
              <Button onClick={() => setRemoving({ mode: "unused", pictures })}>
                {t("admin.pictures.tidy.action", { count: pictures.length })}
              </Button>
            ) : undefined
          }
        >
          <p className="border-border border-b px-[18px] py-3 text-sm text-text-3">
            {t(`${texts}.lead.${list}`, { days: UNUSED_PICTURE_DAYS })}
          </p>
          {pictures.length === 0 ? (
            <PanelMessage>{t(`admin.pictures.empty.${list}`)}</PanelMessage>
          ) : (
            <ul className="m-0 list-none p-0" aria-label={t(`admin.pictures.list.${list}`)}>
              {pictures.map((picture) => (
                <PictureRow
                  key={picture.hash}
                  picture={picture}
                  purpose={purpose}
                  busy={allow.isPending}
                  onRemove={() => setRemoving({ mode: "for-good", pictures: [picture] })}
                  onAllow={() =>
                    allow.mutate(
                      { hash: picture.hash, purpose },
                      {
                        onSuccess: () => {
                          setStatus(t("admin.pictures.allowed", { hash: shortHash(picture.hash) }));
                          // Its button is gone.
                          statusLine.current?.focus();
                        },
                      },
                    )
                  }
                />
              ))}
            </ul>
          )}
          <Pages
            page={page}
            count={Math.max(1, Math.ceil(total / PICTURE_PAGE_SIZE))}
            onPage={(next) =>
              props.onSearchChange({ ...props.search, page: next === 1 ? undefined : next })
            }
          />
        </Panel>
      </>
    );
  }

  return (
    <AdminPage
      title={t("admin.pictures.title")}
      subtitle={t(`${texts}.subtitle`)}
      forbidden={forbidden}
    >
      {allow.isError && !forbidden && (
        <p role="alert" className="text-error-text text-sm">
          {t(orUnknown(allow.error, "admin.errors.failed"))}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented
          label={t("admin.pictures.purposes")}
          value={purpose ?? "document"}
          options={PICTURE_PURPOSES.map((value) => ({
            value,
            label: t(`admin.pictures.purpose.${value}`),
          }))}
          onChange={(next) => {
            setStatus("");
            props.onSearchChange({
              ...(props.search.list === undefined ? {} : { list: props.search.list }),
              ...(next === "document" ? {} : { purpose: next }),
            });
          }}
        />
        <Segmented
          label={t("admin.pictures.lists")}
          value={list}
          options={PICTURE_LISTS.map((value) => ({
            value,
            label: t(`admin.pictures.list.${value}`),
          }))}
          onChange={(next) => {
            setStatus("");
            props.onSearchChange({
              ...(next === DEFAULT_PICTURE_LIST ? {} : { list: next }),
              ...(purpose === undefined ? {} : { purpose }),
            });
          }}
        />
        {/* Never hidden: a hidden line takes no focus. */}
        <p
          ref={statusLine}
          tabIndex={-1}
          role="status"
          className="text-sm text-text-2 outline-none"
        >
          {status}
        </p>
      </div>
      {body}
      <RemovePicturesDialog
        target={removing}
        purpose={purpose}
        onClose={() => setRemoving(undefined)}
        onRemoved={(target, answer) => {
          setRemoving(undefined);
          const [chosen] = target.pictures;
          setStatus(
            target.mode === "for-good" && chosen !== undefined
              ? // One that stayed was deleted for good by somebody else in the meantime.
                t(
                  chosen.removed === null
                    ? "admin.pictures.forGood.done"
                    : "admin.pictures.refuseUpload.done",
                  { hash: shortHash(chosen.hash) },
                )
              : [
                  t("admin.pictures.tidy.done", { count: answer.removed.length }),
                  ...(answer.kept.length === 0
                    ? []
                    : [t("admin.pictures.tidy.kept", { count: answer.kept.length })]),
                ].join(" "),
          );
        }}
        onFocusLost={() => statusLine.current?.focus()}
      />
    </AdminPage>
  );
}

const TYPE_NAMES = { "image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WebP" } as const;

/** How many pictures there are, what they take of the limit, and what tidying up would free. */
function Store({ store }: { readonly store: PicturesResponse["store"] }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const size = (bytes: number) => pictureSize(locale, bytes);
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
      <Kpi
        label={t("admin.pictures.store.count")}
        value={store.count}
        meta={t("admin.pictures.store.each", { size: size(store.maxPictureBytes) })}
      />
      <Kpi
        label={t("admin.pictures.store.used")}
        value={size(store.bytes)}
        meta={t("admin.pictures.store.of", { size: size(store.maxTotalBytes) })}
      />
      <Kpi
        label={t("admin.pictures.store.unused")}
        value={store.unused.count}
        meta={size(store.unused.bytes)}
      />
    </div>
  );
}

function PictureRow(props: {
  readonly picture: AdminPicture;
  readonly purpose: PicturesSearch["purpose"];
  readonly busy: boolean;
  readonly onRemove: () => void;
  readonly onAllow: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { picture, purpose } = props;
  const texts = textsOf(purpose);
  // One of a knowledge source is not to be had by its address alone, except here.
  const url = purpose === undefined ? pictureUrl(picture.hash) : adminPictureUrl(picture.hash);
  const { removed } = picture;
  const hash = shortHash(picture.hash);
  const more = picture.useCount - picture.uses.length;
  return (
    <li
      className="flex flex-wrap items-start gap-4 border-border border-b px-[18px] py-3 last:border-b-0"
      data-picture={picture.hash}
    >
      {removed === null ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="grid size-20 flex-none place-items-center overflow-hidden rounded border border-border bg-surface-subtle"
        >
          <img
            src={url}
            alt={t("admin.pictures.open", { hash })}
            loading="lazy"
            className="max-h-full max-w-full object-contain"
          />
        </a>
      ) : (
        <div
          aria-hidden="true"
          className="size-20 flex-none rounded border border-border border-dashed"
        />
      )}
      <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[13px]" title={picture.hash}>
            {hash}
          </span>
          <span className="text-text-3">
            {t("admin.pictures.facts", {
              type: TYPE_NAMES[picture.type],
              width: picture.width,
              height: picture.height,
              size: pictureSize(locale, picture.bytes),
            })}
          </span>
          {removed !== null && (
            <Chip>{t(removed.refused ? "admin.pictures.refused" : "admin.pictures.tidied")}</Chip>
          )}
        </div>
        <p className="text-text-3">
          {t(
            picture.uploadedBy === null ? "admin.pictures.uploaded" : "admin.pictures.uploadedBy",
            {
              at: formatDateTime(locale, picture.uploadedAt),
              person: picture.uploadedBy,
            },
          )}
          {removed !== null && (
            <> {t("admin.pictures.removedAt", { at: formatDateTime(locale, removed.at) })}</>
          )}
        </p>
        {picture.useCount === 0 ? (
          <p className="text-text-3">{t(`${texts}.noUse`)}</p>
        ) : (
          <div>
            <p className="text-text-3">{t("admin.pictures.uses")}</p>
            <ul className={`m-0 list-none p-0 text-xs ${purpose === undefined ? "font-mono" : ""}`}>
              {picture.uses.map((path) => (
                <li key={path} className="break-all">
                  {path}
                </li>
              ))}
              {more > 0 && (
                <li className="font-sans text-text-3">{t(`${texts}.moreUses`, { count: more })}</li>
              )}
            </ul>
          </div>
        )}
      </div>
      {removed?.refused === true ? (
        <Button
          disabled={props.busy}
          onClick={props.onAllow}
          aria-label={t("admin.pictures.allowNamed", { hash })}
        >
          {t("admin.pictures.allow")}
        </Button>
      ) : (
        <Button
          onClick={props.onRemove}
          aria-label={t(
            removed === null ? "admin.pictures.forGood.named" : "admin.pictures.refuseNamed",
            { hash },
          )}
        >
          {t(removed === null ? "admin.pictures.forGood.action" : "admin.pictures.refuse")}
        </Button>
      )}
    </li>
  );
}

function Pages(props: {
  readonly page: number;
  readonly count: number;
  readonly onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (props.count === 1) return null;
  return (
    <nav
      aria-label={t("admin.pictures.pages.label")}
      className="flex flex-wrap items-center gap-3 border-border border-t px-[18px] py-3 text-sm"
    >
      <Button disabled={props.page === 1} onClick={() => props.onPage(props.page - 1)}>
        {t("admin.pictures.pages.previous")}
      </Button>
      <span className="text-text-3">
        {t("admin.pictures.pages.current", { page: props.page, count: props.count })}
      </span>
      <Button disabled={props.page === props.count} onClick={() => props.onPage(props.page + 1)}>
        {t("admin.pictures.pages.next")}
      </Button>
    </nav>
  );
}
