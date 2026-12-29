/**
 * The contract between the edit panel "Änderung vorschlagen" and its guided forms (the segments
 * of the KeyUser design): a form turns its fields into `EditOperation`s, the panel previews,
 * submits and maps the refusals (`features/edit/use-edit.ts`) and hands each form the error text
 * of its refused fields. A new form is one more entry of `EDIT_FORMS` (edit-forms.ts).
 */
import type { Area, EditPreview } from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import type { CompanyModel, DataKey, Diagnostic, EditOperation, OrgKey } from "@c4visual/model";
import type { ComponentType } from "react";
import type { Areas } from "../../lib/areas";

export interface EditFormProps {
  readonly model: CompanyModel;
  /** The department the page shows (the panel follows its select). */
  readonly department: OrgKey;
  /** Expert mode: element keys beside the names. */
  readonly technical: boolean;
  /** The form's state as operations, after each change; empty while there is nothing to change. */
  readonly onOperations: (operations: readonly EditOperation[]) => void;
  /**
   * The 12px error text under a field: the field `field` of operation `index` is refused (by the
   * schema, a 400 `bad_request` or the planner's `invalid_edit`). The form marks it with the 1px
   * `error-line` border and `aria-invalid`.
   */
  readonly fieldError: (index: number, field: string) => string | undefined;
  /** While a submit runs. */
  readonly disabled: boolean;
  /**
   * The findings of the ref's head (the compiled ref the page shows); the panel passes them, a
   * section form (`SectionEdit`) does not.
   */
  readonly diagnostics?: readonly Diagnostic[];
  /** The preview of the operations the form reported last, once it is ready. */
  readonly preview?: EditPreview | undefined;
  /**
   * The finding the form was opened from ("Datenfluss erfassen" on a Medienbruch card): the form
   * starts with the fields it implies filled.
   */
  readonly finding?: Diagnostic;
  /**
   * Where „Feld vorschlagen / beschreiben“ starts when a page opened it (Mein Bereich's „Felder
   * unserer Daten“, a „Felder“ section of an object or record page).
   */
  readonly dataField?: DataFieldStart;
  /** The areas the panel shows (ADR-0055): the form offers no element of one that is off. */
  readonly areas?: Areas;
}

/** The start of „Feld vorschlagen / beschreiben“: the data and whether to describe a field. */
export interface DataFieldStart {
  /** The attribute group, the object without groups or the record; else the form's first. */
  readonly holder?: DataKey;
  /** „Vorhandenes Feld beschreiben“ instead of „Neues Feld vorschlagen“. */
  readonly describe: boolean;
}

/** What `EditFormDefinition.remains` reads: the head, the previewed operations and their preview. */
export interface EditRemainsInput {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly operations: readonly EditOperation[];
  readonly preview: EditPreview;
}

export interface EditFormDefinition {
  /** Stable id of the segment. */
  readonly id: string;
  /** The segment's label ("Beschreibung korrigieren"). */
  readonly label: ResourceKey<"ui">;
  /** The area it changes something of; the form goes when an admin switched that off (ADR-0055). */
  readonly area?: Area;
  readonly Form: ComponentType<EditFormProps>;
  /**
   * The fields of `operation` the form shows, so the panel knows which refusals go under a field
   * and which become a note.
   */
  readonly fields: (operation: EditOperation) => readonly string[];
  /**
   * Findings of the head the form's change is about that the plan keeps: BEFUNDE shows them with
   * the neutral "bleibt" chip, next to the introduced and resolved ones ("Daten fließen anders":
   * a Medienbruch a manual interface documents).
   */
  readonly remains?: (input: EditRemainsInput) => readonly Diagnostic[];
}
