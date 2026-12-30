import type { DocumentPicture } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { DEFAULT_REF } from "../../lib/refs";
import { differingBlocks } from "./differing-blocks";
import {
  blocksOf,
  MarkdownView,
  type PageLink,
  type TextTree,
  useMarkdownTrees,
} from "./document-markdown";
import { documentTextQuery } from "./queries";

/**
 * The text on `main` and the scenario's, whole and beside each other, below each other on a phone. The blocks only
 * one of them has are marked. No editor: every audience reads this page, and the diff editor is the Experts'.
 */
export function CompareDialog(props: {
  /** The document on `main`, which may have another name there. */
  readonly mainKey: DocumentKey;
  readonly scenario: string;
  /** `undefined` while it is loaded, `null` when it could not be. */
  readonly text: string | null | undefined;
  readonly pictures: readonly DocumentPicture[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const main = useQuery(documentTextQuery(DEFAULT_REF, props.mainKey));
  const loading = main.isPending || props.text === undefined;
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
          {main.data?.text == null || props.text == null ? (
            <p role={loading ? "status" : "alert"} className="text-sm text-text-muted">
              {t(loading ? "documents.text.loading" : "documents.compare.failed")}
            </p>
          ) : (
            <TextSides
              left={{
                title: t("documents.compare.main"),
                text: main.data.text,
                pictures: main.data.pictures,
              }}
              right={{
                title: t("documents.compare.scenario", { name: props.scenario }),
                text: props.text,
                pictures: props.pictures,
              }}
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

/** One of two texts that stand beside each other. */
export interface Side {
  readonly title: string;
  readonly text: string;
  readonly pictures: readonly DocumentPicture[];
}

/** Two whole texts beside each other, below each other on a phone, with what only one of them has marked. */
export function TextSides({ left, right }: { readonly left: Side; readonly right: Side }) {
  const [before, after] = useMarkdownTrees(left.text, right.text);
  return <BothSides left={{ ...left, tree: before }} right={{ ...right, tree: after }} />;
}

/** A side whose text was read already, as `useMarkdownTree` says it. */
export type ReadSide = Side & { readonly tree: TextTree };

/** {@link TextSides} of texts that were read already. */
export function BothSides(props: {
  readonly left: ReadSide;
  readonly right: ReadSide;
  readonly PageLink?: PageLink | undefined;
  /** The language of both texts, when it is not the one of the app. */
  readonly lang?: string | undefined;
}) {
  const { left, right, PageLink, lang } = props;
  const [before, after] = [blocksOf(left.tree), blocksOf(right.tree)];
  const marks = useMemo(
    () =>
      before === undefined || after === undefined ? undefined : differingBlocks(before, after),
    [before, after],
  );
  const sides = [
    { ...left, marked: marks?.before },
    { ...right, marked: marks?.after },
  ];
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {sides.map(({ title, ...side }) => (
        <section key={title} aria-label={title} className="min-w-0">
          <h2 className="mb-3 border-border border-b pb-2 font-semibold text-base">{title}</h2>
          <div lang={lang}>
            <MarkdownView
              text={side.text}
              tree={side.tree}
              pictures={side.pictures}
              headingLevel={3}
              {...(side.marked === undefined ? {} : { marked: side.marked })}
              {...(PageLink === undefined ? {} : { PageLink })}
            />
          </div>
        </section>
      ))}
    </div>
  );
}
