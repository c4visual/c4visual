import type { BpmnViewHandle } from "@c4visual/diagram-ui";
import type { Locale } from "@c4visual/i18n";
import type { Process } from "@c4visual/model";
import type { ViewGraph } from "@c4visual/views";
import { renderViewSvg } from "@c4visual/views/export";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import type { Compiled } from "../views/compiled";
import { dslPath, usePlainT } from "../views/text";
import { ExportMenu, type ExportSource } from "./export-menu";

/** A handle is usable only with the exact compiled/view/language snapshot that mounted it. */
export interface JourneyDrawing {
  readonly compiled: Compiled;
  readonly graph: ViewGraph;
  readonly locale: Locale;
  /** The Flow pane's picture export (its zoom is the presentation bar's). */
  readonly handle: Pick<BpmnViewHandle, "saveSVG">;
}

/** The two visible journey diagrams keep their own marks; a pending Flow never falls back. */
export function JourneyExportMenu(props: {
  readonly compiled: Compiled | undefined;
  readonly graph: ViewGraph | undefined;
  readonly process: Process | undefined;
  readonly currentRef: string;
  readonly drawing: JourneyDrawing | undefined;
  readonly disabled?: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const [choice, setChoice] = useState<"flow" | "path">("flow");
  const hasBpmn = props.process?.bpmnFile !== undefined;
  const mode = hasBpmn ? choice : "path";
  const { graph, drawing } = props;
  const currentDrawing =
    drawing !== undefined &&
    drawing.compiled === props.compiled &&
    drawing.graph === graph &&
    drawing.locale === locale
      ? drawing
      : undefined;
  const source: ExportSource | undefined =
    mode === "flow"
      ? currentDrawing === undefined
        ? undefined
        : {
            picture: (metadata, theme, accent) =>
              currentDrawing.handle.saveSVG({ metadata, theme, accent }),
          }
      : graph === undefined
        ? undefined
        : {
            picture: (metadata, theme, accent) =>
              renderViewSvg(graph, {
                metadata,
                theme,
                accent,
                labelText: (label) => ("text" in label ? label.text : pt(label.key, label.params)),
              }),
          };
  const name = t(mode === "flow" ? "explore.journey.flow" : "explore.journey.path");
  return (
    <ExportMenu
      compiled={props.compiled}
      currentRef={props.currentRef}
      title={`${props.process?.name ?? t("shell.pages.processJourney")} · ${name}`}
      fileName={`${t("export.fileName.journey")}${props.process === undefined ? "" : `-${dslPath(props.process.key)}`}-${t(`export.fileName.${mode}`)}`}
      source={source}
      disabled={props.disabled === true || props.process === undefined || graph === undefined}
      {...(hasBpmn
        ? {
            choice: {
              value: mode,
              onChange: (value: string) => {
                if (value === "flow" || value === "path") setChoice(value);
              },
              options: [
                { value: "flow", label: t("explore.journey.flow") },
                { value: "path", label: t("explore.journey.path") },
              ],
            },
          }
        : {})}
    />
  );
}
