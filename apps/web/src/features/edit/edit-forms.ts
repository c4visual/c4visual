/**
 * The segments of "Änderung vorschlagen", in the KeyUser design's order ("Wir nutzen ein Werkzeug,
 * das fehlt", "Daten fließen anders", "Beschreibung korrigieren"), then „Kennzahl
 * vorschlagen“ and „Bericht vorschlagen“ and „Feld vorschlagen /
 * beschreiben“; the first one is open when the panel starts. Each guided form is one
 * entry; the forms still to come go into that order.
 */
import type { EditFormDefinition } from "./edit-form";
import { DATA_FIELD_FORM } from "./forms/data-field-form";
import { DATA_FLOW_FORM } from "./forms/data-flow-form";
import { DESCRIPTION_FORM } from "./forms/description-form";
import { LOCAL_TOOL_FORM } from "./forms/local-tool-form";
import { MEASURE_FORM } from "./forms/measure-form";
import { REPORT_FORM } from "./forms/report-form";

export const EDIT_FORMS: readonly EditFormDefinition[] = [
  LOCAL_TOOL_FORM,
  DATA_FLOW_FORM,
  DESCRIPTION_FORM,
  MEASURE_FORM,
  REPORT_FORM,
  DATA_FIELD_FORM,
];
