/**
 * „Entwurf der KI“ above a text that came from a draft (#577): what to check in it, the points it leaves open, the sentences with numbers a revision changed, where the AI sees the
 * files and the model apart, the sentences it found that speak to an AI, and the pictures the text does not show.
 */
import type { DocumentDraft } from "@c4visual/api-contract";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Panel } from "../views/ui/panel";
import { draftPictureUrl, picturesOfDraft } from "./ai-draft-data";
import { DiscardDialog } from "./ai-draft-discard";
import { ChangedFigures } from "./changed-figures";

export function AiDraftPanel(props: {
  /** `undefined`: the server has deleted it meanwhile; the text of this browser stays. */
  readonly draft: DocumentDraft | undefined;
  /** `undefined` while the text is not in the visual editor: nobody has counted them. */
  readonly openPoints: number | undefined;
  /** Of a revision: the text it began with and the one that is written now ({@link ChangedFigures}). */
  readonly compared: Parameters<typeof ChangedFigures>[0] | undefined;
  /** The pictures the text shows now. */
  readonly shown: ReadonlySet<string>;
  readonly disabled: boolean;
  /** Puts a picture where the cursor stands; `undefined` while the text is not in the visual editor. */
  readonly onInsert: ((hash: string) => void) | undefined;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const { draft, openPoints } = props;
  const contradictions = draft?.result?.contradictions ?? [];
  const addressedToAi = draft?.result?.addressedToAi ?? [];
  const chosen = new Set(draft?.result?.unplaced);
  const unplaced =
    draft === undefined
      ? []
      : picturesOfDraft(draft).filter(({ hash }) => chosen.has(hash) && !props.shown.has(hash));
  return (
    <Panel
      title={t("documents.aiDraft.panel.title")}
      actions={
        <Button className="min-h-9" disabled={props.disabled} onClick={() => setAsking(true)}>
          {t("documents.aiDraft.panel.discard")}
        </Button>
      }
      bodyClassName="flex flex-col gap-3 px-[18px] py-4 text-sm"
      aria-label={t("documents.aiDraft.panel.title")}
      data-ai-draft=""
    >
      <p className="m-0">
        {t("documents.aiDraft.panel.intro")} {t("documents.aiDraft.panel.names")}
      </p>
      {openPoints !== undefined && (
        <p role="status" className="m-0 font-semibold" data-open-points={openPoints}>
          {openPoints === 0
            ? t("documents.aiDraft.panel.noOpen")
            : t("documents.write.openPoints", { count: openPoints })}
        </p>
      )}
      {props.compared !== undefined && <ChangedFigures {...props.compared} />}
      {draft === undefined && <DialogNote>{t("documents.aiDraft.panel.picturesGone")}</DialogNote>}
      {addressedToAi.length > 0 && (
        <section className="flex flex-col gap-2 border-border border-t pt-3">
          <h3 className="m-0 font-semibold text-sm">
            {t("documents.aiDraft.panel.addressedToAi")}
          </h3>
          <p className="m-0 text-text-2">{t("documents.aiDraft.panel.addressedToAiHelp")}</p>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
            {addressedToAi.map(({ source, says }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list of one draft never changes
              <li key={index} className="break-words">
                {/* A new document has no present text: then the AI only left the file's name out. */}
                {(source !== "" || draft?.base != null) && (
                  <span className="font-semibold">
                    {source === "" ? t("documents.aiDraft.panel.presentText") : source}
                  </span>
                )}
                {/* Words of a file nobody vouches for: a quotation, as text. */}
                <blockquote className="m-0 border-border border-l-2 pl-3 text-text-2">
                  {says}
                </blockquote>
              </li>
            ))}
          </ul>
        </section>
      )}
      {contradictions.length > 0 && (
        <section className="flex flex-col gap-2 border-border border-t pt-3">
          <h3 className="m-0 font-semibold text-sm">
            {t("documents.aiDraft.panel.contradictions")}
          </h3>
          <p className="m-0 text-text-2">{t("documents.aiDraft.panel.contradictionsHelp")}</p>
          <div className="relative overflow-x-auto overflow-y-hidden">
            <table className="w-full min-w-[560px] table-fixed border-collapse text-[13px]">
              <thead className="text-left text-text-muted">
                <tr>
                  {(["source", "says", "model"] as const).map((column) => (
                    <th key={column} scope="col" className="py-1.5 pr-3 font-semibold">
                      {t(`documents.aiDraft.panel.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {contradictions.map(({ source, says, model }, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the list of one draft never changes
                  <tr key={index} className="border-border border-t align-top">
                    <td className="break-words py-1.5 pr-3">
                      {source === "" ? t("documents.aiDraft.panel.presentText") : source}
                    </td>
                    <td className="break-words py-1.5 pr-3">{says}</td>
                    <td className="break-words py-1.5 pr-3">{model}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {draft !== undefined && unplaced.length > 0 && (
        <section className="flex flex-col gap-2 border-border border-t pt-3">
          <h3 className="m-0 font-semibold text-sm">{t("documents.aiDraft.panel.unplaced")}</h3>
          <p className="m-0 text-text-2">{t("documents.aiDraft.panel.insertHint")}</p>
          <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
            {unplaced.map(({ hash, file, number }, index) => (
              <li key={hash} className="flex w-[150px] flex-col gap-1.5 text-[13px]">
                <span className="flex h-24 items-center justify-center rounded border border-border bg-surface-subtle">
                  <img
                    src={draftPictureUrl(draft.id, hash)}
                    alt={t("documents.aiDraft.pictures.of", { number, file })}
                    className="max-h-24 max-w-full object-contain"
                  />
                </span>
                <Button
                  className="min-h-9"
                  disabled={props.disabled || props.onInsert === undefined}
                  aria-label={t("documents.aiDraft.panel.insertNamed", { number: index + 1 })}
                  onClick={() => props.onInsert?.(hash)}
                >
                  {t("documents.aiDraft.panel.insert")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <DiscardDialog
        open={asking}
        onDiscard={() => {
          setAsking(false);
          props.onDiscard();
        }}
        onKeep={() => setAsking(false)}
      />
    </Panel>
  );
}
