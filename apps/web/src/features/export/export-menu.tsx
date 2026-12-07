import { useValueColours } from "@c4visual/diagram-ui";
import { elementsOfKind } from "@c4visual/model";
import { tableCsv, type ViewGraph, type ViewLabel } from "@c4visual/views";
import {
  colouredProperty,
  type ExportAccent,
  type ExportMetadata,
  type ExportTheme,
  renderTableSvg,
  renderViewSvg,
  type SvgExport,
} from "@c4visual/views/export";
import { ChevronDownIcon, DownloadIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { currentLocale } from "../../i18n";
import { fileNamePart } from "../../lib/download";
import { useOptionalAudience } from "../../preferences/audience-provider";
import { useBranding } from "../../theme/branding-provider";
import { useToday } from "../portfolio/today";
import type { Compiled } from "../views/compiled";
import { usePlainT } from "../views/text";
import { downloadBlob, printSvg, rasterizeSvg } from "./browser-export";
import { dbtTargets } from "./dbt-targets";
import { tableXlsx } from "./table-xlsx";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The AI context pack's formats in the menu, with their file extension and media type. */
const CONTEXT_PACK_FILES = {
  markdown: { extension: "md", type: "text/markdown;charset=utf-8" },
  json: { extension: "json", type: "application/json;charset=utf-8" },
} as const;
type ContextPackFormat = keyof typeof CONTEXT_PACK_FILES;

/** The dbt file's media type (RFC 9512). */
const DBT_TYPE = "application/yaml;charset=utf-8";

/**
 * The view's localized title as an Excel tab name: none of `[]:*?/\`, at most 31 characters, no
 * apostrophe at either end (the cut can leave one there), and never the reserved name "History".
 */
export function sheetName(title: string): string {
  const name = title
    .replace(/[[\]:*?/\\]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 31)
    .replace(/^[\s']+|[\s']+$/gu, "");
  if (name === "") return "C4visual";
  return name.toLowerCase() === "history" ? `${name}_` : name;
}
/** The exact shown graph or rows; BPMN supplies its own viewer-generated SVG. */
export interface ExportSource {
  readonly picture: (
    metadata: ExportMetadata,
    theme: ExportTheme,
    accent?: ExportAccent,
  ) => SvgExport | Promise<SvgExport>;
  readonly rows?: readonly (readonly string[])[];
}
export function ExportMenu(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly title: string;
  readonly fileName: string;
  readonly source: ExportSource | undefined;
  readonly disabled?: boolean;
  readonly theme?: ExportTheme;
  /** Two independently shown journey diagrams; choosing one never substitutes the other. */
  readonly choice?: {
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly options: readonly { readonly value: string; readonly label: string }[];
  };
}) {
  const { t, i18n } = useTranslation();
  // The AI context pack is an Expert export ("Who sees and does what").
  const expert = useOptionalAudience() === "expert";
  const date = useToday();
  const branding = useBranding();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<false | "picture" | "pack" | "dbt">(false);
  const [theme, setTheme] = useState<ExportTheme>(props.theme ?? "light");
  // The dbt download's targets: the open ref's DWH systems, Expert mode only.
  const model = props.compiled?.model;
  const targets = useMemo(
    () => (expert && model !== undefined ? dbtTargets(model) : []),
    [expert, model],
  );
  const [chosenTarget, setChosenTarget] = useState<string | undefined>(undefined);
  // The chosen system while the ref still has it, else the first (a ref switch keeps no stale one).
  const dbtTarget = targets.find((target) => target.key === chosenTarget) ?? targets[0];
  const download = async (format: "svg" | "png" | "pdf" | "csv" | "xlsx") => {
    const { compiled, source } = props;
    if (compiled === undefined || source === undefined || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const metadata: ExportMetadata = {
        company: elementsOfKind(compiled.model, "company")[0]?.name ?? "C4visual",
        view: props.title,
        ref: props.currentRef,
        commit: compiled.commit,
        date,
        asOf: t("export.asOf"),
      };
      const name = `${fileNamePart(props.fileName)}-${fileNamePart(props.currentRef)}-${date}`;
      if (format === "csv" || format === "xlsx") {
        if (source.rows === undefined) throw new Error("No table");
        const blob =
          format === "csv"
            ? new Blob([tableCsv(source.rows)], { type: "text/csv;charset=utf-8" })
            : new Blob([new Uint8Array(tableXlsx(sheetName(props.title), source.rows))], {
                type: XLSX_TYPE,
              });
        downloadBlob(`${name}.${format}`, blob);
      } else {
        const picture = await source.picture(metadata, theme, branding.accent?.[theme]);
        if (format === "pdf") await printSvg(picture, `${name}.pdf`);
        else
          downloadBlob(
            `${name}.${format}`,
            format === "png"
              ? await rasterizeSvg(picture)
              : new Blob([picture.svg], { type: "image/svg+xml;charset=utf-8" }),
          );
      }
    } catch {
      setFailed("picture");
    } finally {
      setBusy(false);
    }
  };
  /**
   * The AI context pack of the open ref, built in the browser from the compiled model (no server
   * round trip): `packages/context-pack`'s text for that commit in the UI language, the bytes MCP
   * `get_context_pack` returns. Loaded on demand, so the view pages do not carry it.
   */
  const downloadContextPack = async (format: ContextPackFormat) => {
    const { compiled } = props;
    if (compiled === undefined || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { contextPack, contextPackJson, contextPackMarkdown } = await import(
        "@c4visual/context-pack"
      );
      const pack = contextPack(compiled.model, {
        locale: currentLocale(i18n),
        commit: compiled.commit,
      });
      const file = CONTEXT_PACK_FILES[format];
      const name = `${fileNamePart(t("export.fileName.contextPack"))}-${fileNamePart(props.currentRef)}-${date}`;
      downloadBlob(
        `${name}.${file.extension}`,
        new Blob([format === "json" ? contextPackJson(pack) : contextPackMarkdown(pack)], {
          type: file.type,
        }),
      );
    } catch {
      setFailed("pack");
    } finally {
      setBusy(false);
    }
  };
  /**
   * The dbt file for the chosen DWH system of the open ref, built in the browser
   * from the compiled model: `packages/context-pack`'s `exportDbt` for that commit in the UI
   * language with the default prefixes, the bytes `c4visual export dbt --system <id>` writes for
   * that ref and language. Named `_c4visual.yml`, as it goes into the dbt project's `models/`
   * folder (`DBT_EXPORT_PATH`). Loaded on demand like the context pack.
   */
  const downloadDbt = async () => {
    const { compiled } = props;
    if (compiled === undefined || dbtTarget === undefined || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { DBT_EXPORT_PATH, exportDbt } = await import("@c4visual/context-pack");
      const text = exportDbt(compiled.model, {
        system: dbtTarget.key,
        locale: currentLocale(i18n),
        commit: compiled.commit,
      });
      const name = DBT_EXPORT_PATH.slice(DBT_EXPORT_PATH.lastIndexOf("/") + 1);
      downloadBlob(name, new Blob([text], { type: DBT_TYPE }));
    } catch {
      setFailed("dbt");
    } finally {
      setBusy(false);
    }
  };
  const disabled =
    props.disabled === true ||
    props.compiled === undefined ||
    (props.source === undefined && props.choice === undefined);
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button disabled={disabled} aria-busy={busy || undefined}>
            <DownloadIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            {t("export.button")}
            <ChevronDownIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {props.choice !== undefined && (
            <>
              <DropdownMenuLabel>{t("export.picture")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                aria-label={t("export.picture")}
                value={props.choice.value}
                onValueChange={props.choice.onChange}
              >
                {props.choice.options.map((option) => (
                  <DropdownMenuRadioItem key={option.value} value={option.value} disabled={busy}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuLabel>{t("export.theme")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            aria-label={t("export.theme")}
            value={theme}
            onValueChange={(value) => {
              if (value === "light" || value === "dark") setTheme(value);
            }}
          >
            <DropdownMenuRadioItem value="light" disabled={busy}>
              {t("export.themeLight")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark" disabled={busy}>
              {t("export.themeDark")}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {(["svg", "png", "pdf"] as const).map((format) => (
            <DropdownMenuItem
              key={format}
              disabled={props.source === undefined || busy}
              onSelect={() => void download(format)}
            >
              {t(`export.${format}`)}
            </DropdownMenuItem>
          ))}
          {props.source?.rows !== undefined && (
            <>
              <DropdownMenuSeparator />
              {(["xlsx", "csv"] as const).map((format) => (
                <DropdownMenuItem
                  key={format}
                  disabled={busy}
                  onSelect={() => void download(format)}
                >
                  {t(`export.${format}`)}
                </DropdownMenuItem>
              ))}
            </>
          )}
          {expert && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t("export.contextPack")}</DropdownMenuLabel>
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => void downloadContextPack("markdown")}
              >
                {t("export.contextPackMarkdown")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onSelect={() => void downloadContextPack("json")}>
                {t("export.contextPackJson")}
              </DropdownMenuItem>
            </>
          )}
          {dbtTarget !== undefined && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t("export.dbt")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                aria-label={t("export.dbt")}
                value={dbtTarget.key}
                onValueChange={setChosenTarget}
              >
                {targets.map((target) => (
                  <DropdownMenuRadioItem key={target.key} value={target.key} disabled={busy}>
                    {target.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuItem disabled={busy} onSelect={() => void downloadDbt()}>
                {t("export.dbtFile")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {busy && (
        <span role="status" className="text-[13px] text-text-3">
          {t("export.busy")}
        </span>
      )}
      {failed && (
        <span role="alert" className="max-w-72 text-[13px] text-error-text">
          {t(
            failed === "pack"
              ? "export.contextPackError"
              : failed === "dbt"
                ? "export.dbtError"
                : "export.error",
          )}
        </span>
      )}
    </div>
  );
}

/** Light is the default export theme, independent of the room's dark presentation setting. */
export function GraphExportMenu(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly graph: ViewGraph | undefined;
  readonly title: string;
  readonly fileName: string;
  readonly disabled?: boolean;
  readonly theme?: "light" | "dark";
  readonly rows?: readonly (readonly string[])[];
}) {
  const t = usePlainT();
  const labelText = (label: ViewLabel) =>
    "text" in label ? label.text : t(label.key, label.params);
  const graph = props.graph;
  // The colours the canvas draws (ADR-0039): Standard's defaults and the profile's, for the
  // landscape's and the capability map's property colourings alike.
  const propertyColours = useValueColours(
    colouredProperty(graph),
    graph?.propertyColoring?.buckets,
  );
  return (
    <ExportMenu
      {...props}
      source={
        graph === undefined
          ? undefined
          : {
              rows: props.rows,
              picture: (metadata, theme, accent) =>
                renderViewSvg(graph, { metadata, labelText, theme, accent, propertyColours }),
            }
      }
    />
  );
}
export function TableExportMenu(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly rows: readonly (readonly string[])[] | undefined;
  readonly title: string;
  readonly fileName: string;
  readonly disabled?: boolean;
  readonly theme?: "light" | "dark";
  readonly legend?: readonly string[];
}) {
  const t = usePlainT();
  const rows = props.rows;
  return (
    <ExportMenu
      {...props}
      source={
        rows === undefined
          ? undefined
          : {
              rows,
              picture: (metadata, theme, accent) =>
                renderTableSvg({
                  metadata,
                  legend: props.legend,
                  rows,
                  theme,
                  accent,
                  labelText: (label) => ("text" in label ? label.text : t(label.key, label.params)),
                }),
            }
      }
    />
  );
}
