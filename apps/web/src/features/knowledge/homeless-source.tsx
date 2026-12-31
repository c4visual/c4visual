/** A knowledge source whose system or module no open version has any more (#660), in „Zu erledigen“: moved to another one, or deleted. */
import type { WaitingEntry } from "@c4visual/api-contract";
import { type CompanyModel, type ElementKey, elementsOfKind } from "@c4visual/model";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale } from "../../i18n/use-locale";
import { ApiRequestError, orUnknown } from "../../lib/api";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { Confirm } from "./confirm";
import { useKnowledgeRights, useKnowledgeWrites } from "./knowledge-data";

type Homeless = Extract<WaitingEntry, { readonly kind: "knowledge" }>;

export function HomelessSourceActions(props: {
  readonly entry: Homeless;
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
}) {
  const { t } = useTranslation();
  const { entry, currentRef, model } = props;
  const { edits } = useKnowledgeRights(currentRef);
  const { remove } = useKnowledgeWrites();
  const [asking, setAsking] = useState<"move" | "delete">();
  if (!edits) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        className="min-h-9"
        disabled={model === undefined}
        aria-label={t("knowledge.moveNamed", { name: entry.name })}
        onClick={() => setAsking("move")}
      >
        {t("knowledge.move")}
      </Button>
      <Button
        className="min-h-9"
        aria-label={t("knowledge.deleteNamed", { name: entry.name })}
        onClick={() => {
          remove.reset();
          setAsking("delete");
        }}
      >
        {t("knowledge.delete")}
      </Button>
      {asking === "move" && model !== undefined && (
        <MoveDialog
          entry={entry}
          currentRef={currentRef}
          model={model}
          onClose={() => setAsking(undefined)}
        />
      )}
      {asking === "delete" && (
        <Confirm
          title={t("knowledge.deleteTitle", { name: entry.name })}
          text={t("knowledge.deleteText")}
          action={t("knowledge.delete")}
          error={remove.isError && t(orUnknown(remove.error, "knowledge.error.delete", "list"))}
          busy={remove.isPending}
          onConfirm={() => remove.mutate(entry.source, { onSuccess: () => setAsking(undefined) })}
          onClose={() => setAsking(undefined)}
        />
      )}
    </div>
  );
}

function MoveDialog(props: {
  readonly entry: Homeless;
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  const { move } = useKnowledgeWrites();
  const { entry, currentRef, model } = props;
  const [element, setElement] = useState<ElementKey>();
  const [tried, setTried] = useState(false);
  const missing = tried && element === undefined ? t("knowledge.dialog.required") : undefined;
  const collator = new Intl.Collator(content);
  const systems = elementsOfKind(model, "system").toSorted((a, b) =>
    collator.compare(a.name, b.name),
  );
  // The database belongs to the system, and so does the list of its tables.
  const modules = (
    entry.sourceKind === "dictionary" ? [] : elementsOfKind(model, "module")
  ).toSorted((a, b) => collator.compare(a.name, b.name));
  const isFull =
    move.error instanceof ApiRequestError && move.error.code === "knowledge_sources_full";
  const save = () => {
    setTried(true);
    if (element === undefined) {
      document.getElementById(id)?.focus();
      return;
    }
    const from = entry.element;
    // The row goes with the list; should that come late, the dialog does not stay.
    move.mutate(
      { source: entry.source, ref: currentRef, from, element },
      { onSuccess: props.onClose },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !move.isPending && props.onClose()}>
      <DialogContent className="w-[480px]">
        <div className="flex flex-col gap-3 px-[18px] py-4">
          <DialogTitle>{t("knowledge.moveTitle", { name: entry.name })}</DialogTitle>
          <DialogDescription>{t("knowledge.moveText")}</DialogDescription>
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>
              {t("knowledge.field.element")}
            </label>
            <select
              id={id}
              lang={content}
              value={element ?? ""}
              disabled={move.isPending}
              aria-invalid={missing !== undefined}
              aria-describedby={missing === undefined ? undefined : `${id}-error`}
              onChange={(event) =>
                setElement((event.currentTarget.value || undefined) as ElementKey | undefined)
              }
              className={fieldClass(missing, "min-h-10 px-2")}
            >
              <option value="">{t("knowledge.choose")}</option>
              {systems.map((system) => (
                <optgroup key={system.key} label={system.name}>
                  <option value={system.key}>{system.name}</option>
                  {modules
                    .filter(({ key }) => key.startsWith(`${system.key}.`))
                    .map((module) => (
                      <option key={module.key} value={module.key}>
                        {module.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <FieldError id={`${id}-error`} text={missing} />
          </div>
          {move.isError && (
            <DialogNote role="alert">
              {t(
                isFull
                  ? "knowledge.error.full"
                  : orUnknown(move.error, "knowledge.error.move", "list"),
              )}
            </DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={move.isPending}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={move.isPending}>
            {t("knowledge.move")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
