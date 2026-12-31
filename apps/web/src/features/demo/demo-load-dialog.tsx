/**
 * "Beispielunternehmen laden": the empty
 * landscape's secondary button for admins and its 520px confirm dialog. "Laden" calls
 * `POST /api/v1/admin/demo`, shows "Wird geladen …" meanwhile and then the landscape of
 * `main`. A refusal (repository not empty, mirror configured) or a failed step is the dialog's
 * error note; the server decides (invariant 8).
 */
import { ROUTES } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { callApi, refsQuery, useRefs, useSession } from "../../lib/api";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { DemoLanguageChoice, demoLanguagesQuery, useDemoLanguage } from "./demo-language";
import { demoMayHaveWritten, demoProblem, offersDemo } from "./demo-load";

/** True when the empty landscape offers the demo load to this session (`offersDemo`). */
export function useOffersDemo(): boolean {
  const session = useSession();
  const refs = useRefs();
  return offersDemo(session.data?.role, refs.data?.refs);
}

/**
 * The secondary button "Beispielunternehmen laden" and the dialog it opens; nothing unless the
 * session is an admin's and the repository has no refs (`offersDemo`).
 */
export function DemoLoadAction() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const offered = useOffersDemo();
  // Open, the dialog stays while the load runs, even once the ref list is no longer empty.
  if (!offered && !open) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("explore.demo.action")}</Button>
      <DemoLoadDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * "Beispielunternehmen laden?" (520px, as the other confirm dialogs): what is loaded and the
 * neutral note that the data stays in the history. While the load runs, the dialog stays open and
 * "Laden" reads "Wird geladen …". After the load every query is read again (the ref list from the
 * answer at once) and the dialog closes onto the landscape of `main` (the one shown, with its
 * search, when that is `main`'s already).
 */
export function DemoLoadDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A comparison names the ref it was picked on: another ref opens without it.
  const otherRefSearch = useOtherRefSearch();
  const landscape = useMatch({ from: "/r/$ref/landscape", shouldThrow: false });
  const demoLanguage = useDemoLanguage(props.open);
  const { language, isPending } = demoLanguage;
  const load = useMutation({
    mutationFn: () =>
      callApi(ROUTES.loadDemo, { body: language === undefined ? undefined : { language } }),
    onSuccess: async (answer) => {
      queryClient.setQueryData(refsQuery.queryKey, answer);
      // Everything changed: every ref's model, the proposals, the audit log.
      void queryClient.invalidateQueries();
      props.onOpenChange(false);
      // The demo is on `main`; an empty repository shows any ref's landscape empty.
      if (landscape?.params.ref !== "main") {
        await navigate({
          to: "/r/$ref/landscape",
          params: { ref: "main" },
          search: otherRefSearch("main"),
        });
      }
    },
    onError: (error) => {
      // A failed step leaves the steps before it: show what landed.
      if (demoMayHaveWritten(error)) void queryClient.invalidateQueries();
      // The server may have refused a language it does not offer any more.
      void queryClient.invalidateQueries({ queryKey: demoLanguagesQuery.queryKey });
    },
  });
  const close = (open: boolean) => {
    if (open || load.isPending) return;
    load.reset();
    props.onOpenChange(false);
  };
  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent className="w-[520px]">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("explore.demo.title")}</DialogTitle>
          <DialogDescription className="mt-1 leading-5">
            {t("explore.demo.description")}
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-3 px-[18px] py-4">
          <DemoLanguageChoice state={demoLanguage} disabled={load.isPending} />
          <DialogNote>{t("explore.demo.note")}</DialogNote>
          {load.isError && <DialogNote role="alert">{t(demoProblem(load.error))}</DialogNote>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={load.isPending} onClick={() => close(false)}>
            {t("explore.demo.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={load.isPending || isPending}
            onClick={() => load.mutate()}
          >
            {load.isPending ? t("explore.demo.loading") : t("explore.demo.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
