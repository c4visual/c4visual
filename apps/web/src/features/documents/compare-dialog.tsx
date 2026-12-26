import type { DocumentTextResponse } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { DEFAULT_REF } from "../../lib/refs";
import { differingBlocks } from "./differing-blocks";
import { MarkdownView, useMarkdownTree } from "./document-markdown";
import { documentTextQuery } from "./queries";

/**
 * The text on `main` and the scenario's, whole and beside each other, below each other on a phone. The blocks only
 * one of them has are marked. No editor: every audience reads this page, and the diff editor is the Experts'.
 */
export function CompareDialog(props: {
  /** The document on `main`, which may have another name there. */
  readonly mainKey: DocumentKey;
  readonly scenario: string;
  readonly text: string;
  readonly pictures: DocumentTextResponse["pictures"];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const main = useQuery(documentTextQuery(DEFAULT_REF, props.mainKey));
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-108px)] w-[1400px] max-w-[calc(100vw-32px)] flex-col">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("documents.compare.title")}</DialogTitle>
          <DialogDescription>{t("documents.compare.help")}</DialogDescription>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: it scrolls, and by keyboard only when it can have the focus */}
        <div
          role="group"
          aria-label={t("documents.compare.title")}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto p-[18px]"
        >
          {main.data?.text == null ? (
            <p role={main.isPending ? "status" : "alert"} className="text-sm text-text-muted">
              {t(main.isPending ? "documents.text.loading" : "documents.compare.failed")}
            </p>
          ) : (
            <Sides
              main={{ text: main.data.text, pictures: main.data.pictures }}
              here={{ text: props.text, pictures: props.pictures }}
              scenario={props.scenario}
            />
          )}
        </div>
        <div className="flex justify-end border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("documents.compare.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Side = Pick<DocumentTextResponse, "pictures"> & { readonly text: string };

function Sides(props: { readonly main: Side; readonly here: Side; readonly scenario: string }) {
  const { t } = useTranslation();
  const main = useMarkdownTree(props.main.text);
  const here = useMarkdownTree(props.here.text);
  const marks = useMemo(
    () => (main == null || here == null ? undefined : differingBlocks(main, here)),
    [main, here],
  );
  const sides = [
    { ...props.main, tree: main, marked: marks?.before, title: t("documents.compare.main") },
    {
      ...props.here,
      tree: here,
      marked: marks?.after,
      title: t("documents.compare.scenario", { name: props.scenario }),
    },
  ];
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {sides.map(({ title, ...side }) => (
        <section key={title} aria-label={title} className="min-w-0">
          <h2 className="mb-3 border-border border-b pb-2 font-semibold text-base">{title}</h2>
          <MarkdownView
            text={side.text}
            tree={side.tree}
            pictures={side.pictures}
            headingLevel={3}
            {...(side.marked === undefined ? {} : { marked: side.marked })}
          />
        </section>
      ))}
    </div>
  );
}
