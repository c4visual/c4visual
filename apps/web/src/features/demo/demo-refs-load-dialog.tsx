/**
 * "Beispielunternehmen daneben laden?" (ADR-0035): the 520px confirm dialog of the ref
 * switcher's admin action, laid out as "Beispielunternehmen laden?". "Laden" calls
 * `POST /api/v1/admin/demo-refs`, shows "Wird geladen …" meanwhile and then opens the landscape
 * of `demo/main`. A refusal (the demo is loaded already) or a failure is the dialog's error note;
 * the server decides (invariant 8).
 */
import { ROUTES } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { callApi, refsQuery } from "../../lib/api";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { DemoLanguageChoice, demoLanguagesQuery, useDemoLanguage } from "./demo-language";
import { DEMO_MAIN, demoRefsProblem } from "./demo-refs-load";

/**
 * The dialog; `open` while the switcher's footer button opened it. After the load the ref list
 * comes from the answer and the dialog closes onto `demo/main`'s landscape. A refusal reads the
 * ref list again, so the switcher shows the demo that is there already.
 */
export function DemoRefsLoadDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A comparison names the ref it was picked on: another ref opens without it.
  const otherRefSearch = useOtherRefSearch();
  const demoLanguage = useDemoLanguage(props.open);
  const { language, isPending } = demoLanguage;
  const load = useMutation({
    mutationFn: () =>
      callApi(ROUTES.loadDemoRefs, { body: language === undefined ? undefined : { language } }),
    onSuccess: async (answer) => {
      queryClient.setQueryData(refsQuery.queryKey, answer);
      props.onOpenChange(false);
      await navigate({
        to: "/r/$ref/landscape",
        params: { ref: DEMO_MAIN },
        search: otherRefSearch(DEMO_MAIN),
      });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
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
      <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("explore.demo.beside.title")}</DialogTitle>
          <DialogDescription className="mt-1 leading-5">
            {t("explore.demo.beside.description")}
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-3 px-[18px] py-4">
          <DemoLanguageChoice state={demoLanguage} disabled={load.isPending} />
          <DialogNote>{t("explore.demo.beside.note")}</DialogNote>
          {load.isError && <DialogNote role="alert">{t(demoRefsProblem(load.error))}</DialogNote>}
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
            {load.isPending ? t("explore.demo.beside.loading") : t("explore.demo.beside.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
