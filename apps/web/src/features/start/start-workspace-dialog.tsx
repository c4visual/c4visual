/**
 * "Eigenes Unternehmen anlegen": on an empty
 * install, beside "Beispielunternehmen laden", a secondary button for Experts and admins and its
 * 520px dialog in the demo load's look, with the field "Name des Unternehmens" and the option "Mit
 * dem Wertstrom Order-to-Cash beginnen" (on by default, #234: the starter value stream in
 * `catalog/value-streams.c4v`). "Anlegen" builds the scaffold of `packages/engine`
 * (`scaffoldFiles`, loaded on demand: it compiles to check) in the UI language and commits it as the first commit of `main` (`commitChanges`,
 * `expectedParent: null`, origin `editor`), then shows the landscape of `main`. A refusal is the
 * dialog's error note; the server decides (invariant 8).
 */

import { EDIT_LIMITS, ROUTES } from "@c4visual/api-contract";
import { type FileSet, starterValueStream } from "@c4visual/model";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { callApi, refsQuery, useRefs, useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useBranding } from "../../theme/branding-provider";
import { INPUT, LABEL } from "../scenarios/create-ref-dialogs";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { companyName, companyNameProblem, offersOwnStart, startProblem } from "./start-workspace";

/** True when the empty landscape offers "Eigenes Unternehmen anlegen" (`offersOwnStart`). */
export function useOffersOwnStart(): boolean {
  const session = useSession();
  const refs = useRefs();
  return offersOwnStart(session.data?.role, refs.data?.refs);
}

/**
 * The secondary button "Eigenes Unternehmen anlegen" and the dialog it opens; nothing unless the
 * session is an Expert's or admin's and `main` has no commit (`offersOwnStart`).
 */
export function StartWorkspaceAction() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const offered = useOffersOwnStart();
  // Open, the dialog stays while the commit runs, even once `main` is in the ref list.
  if (!offered && !open) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("explore.start.action")}</Button>
      <StartWorkspaceDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * "Eigenes Unternehmen anlegen?" (520px, as the demo load's dialog): what is created, the name
 * field (the company name of the branding, else empty) and the note on what comes next. While the
 * commit runs, the dialog stays open and "Anlegen" reads "Wird angelegt …".
 */
export function StartWorkspaceDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const branding = useBranding();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A comparison names the ref it was picked on: another ref opens without it.
  const otherRefSearch = useOtherRefSearch();
  const landscape = useMatch({ from: "/r/$ref/landscape", shouldThrow: false });
  const id = useId();
  const [typed, setTyped] = useState(branding.name ?? "");
  const [tried, setTried] = useState(false);
  // The starter value stream, on by default: the process map has its stream from the start.
  const [wantsStream, setWithStream] = useState(true);
  const hasStreams = useAreas(DEFAULT_REF).isOn("valueStreams");
  const withStream = wantsStream && hasStreams;
  const problem = companyNameProblem(typed);
  const showProblem = problem !== undefined && (tried || typed !== "");

  const start = useMutation({
    mutationFn: async ({ name, stream }: { name: string; stream: boolean }) => {
      const { scaffoldFiles } = await import("@c4visual/engine");
      const files: FileSet = await scaffoldFiles({
        company: name,
        locale,
        texts: {
          organization: t("scaffold.template.organization"),
          systems: t("scaffold.template.systems"),
          department: t("scaffold.template.department"),
          valueStreams: t("scaffold.template.valueStreams"),
        },
        fallbackName: t("scaffold.companyName"),
        ...(stream
          ? {
              valueStream: starterValueStream({
                name: t("import.template.starter.valueStream.name"),
                stage: {
                  anfrage: t("import.template.starter.valueStream.stage.anfrage"),
                  angebot: t("import.template.starter.valueStream.stage.angebot"),
                  auftrag: t("import.template.starter.valueStream.stage.auftrag"),
                  planung: t("import.template.starter.valueStream.stage.planung"),
                  fertigung: t("import.template.starter.valueStream.stage.fertigung"),
                  versand: t("import.template.starter.valueStream.stage.versand"),
                  faktura: t("import.template.starter.valueStream.stage.faktura"),
                  zahlung: t("import.template.starter.valueStream.stage.zahlung"),
                },
              }),
            }
          : {}),
      });
      return callApi(ROUTES.commitChanges, {
        params: { ref: DEFAULT_REF },
        body: {
          expectedParent: null,
          changes: {
            upsert: [...files].map(([path, content]) => ({ path, content })),
            delete: [],
          },
          origin: "editor",
        },
      });
    },
    onSuccess: async () => {
      // Everything changed: the ref list, every ref's model.
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries();
      props.onOpenChange(false);
      if (landscape?.params.ref !== DEFAULT_REF) {
        await navigate({
          to: "/r/$ref/landscape",
          params: { ref: DEFAULT_REF },
          search: otherRefSearch(DEFAULT_REF),
        });
      }
    },
  });

  const close = (open: boolean) => {
    if (open || start.isPending) return;
    start.reset();
    setTried(false);
    props.onOpenChange(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem !== undefined || start.isPending) return;
    start.mutate({ name: companyName(typed), stream: withStream });
  };

  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent className="w-[520px]">
        <form onSubmit={submit} noValidate>
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>{t("explore.start.title")}</DialogTitle>
            <DialogDescription className="mt-1 leading-5">
              {t(hasStreams ? "explore.start.description" : "explore.start.descriptionNoStream")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-3 px-[18px] py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={id} className={LABEL}>
                {t("explore.start.name")}
              </label>
              <input
                id={id}
                type="text"
                value={typed}
                onChange={(event) => setTyped(event.currentTarget.value)}
                aria-invalid={showProblem}
                aria-describedby={`${id}-hint`}
                autoComplete="organization"
                disabled={start.isPending}
                className={INPUT}
              />
              <p
                id={`${id}-hint`}
                role={showProblem ? "alert" : undefined}
                className={cn(
                  "text-[13px] leading-[19px]",
                  showProblem ? "text-error-text" : "text-text-3",
                )}
              >
                {showProblem && problem === "empty"
                  ? t("explore.start.nameEmpty")
                  : showProblem && problem === "tooLong"
                    ? t("explore.start.nameTooLong", { max: EDIT_LIMITS.name })
                    : t("explore.start.nameHint")}
              </p>
            </div>
            {hasStreams && (
              <label
                htmlFor={`${id}-stream`}
                className="flex cursor-pointer items-start gap-2.5 text-[14px] text-text"
              >
                <input
                  id={`${id}-stream`}
                  type="checkbox"
                  checked={withStream}
                  onChange={(event) => setWithStream(event.currentTarget.checked)}
                  disabled={start.isPending}
                  aria-describedby={`${id}-stream-hint`}
                  className="mt-0.5 size-4 shrink-0 accent-[var(--c4v-accent-fill)]"
                  data-start-value-stream=""
                />
                <span className="flex flex-col gap-0.5">
                  {t("explore.start.valueStream")}
                  <span id={`${id}-stream-hint`} className="text-[13px] text-text-3 leading-[19px]">
                    {t("explore.start.valueStreamHint")}
                  </span>
                </span>
              </label>
            )}
            <DialogNote>{t("explore.start.note")}</DialogNote>
            {start.isError && <DialogNote role="alert">{t(startProblem(start.error))}</DialogNote>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button type="button" disabled={start.isPending} onClick={() => close(false)}>
              {t("explore.start.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={start.isPending}>
              {start.isPending ? t("explore.start.creating") : t("explore.start.confirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
