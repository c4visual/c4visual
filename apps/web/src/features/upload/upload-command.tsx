import { FileSpreadsheetIcon, UploadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CommandGroup, CommandItem, CommandItemHint } from "../../components/ui/command";
import { useImport } from "../import/import-provider";
import { useUpload } from "./upload-provider";

/**
 * The palette's "Aktionen" group (Main design): "Dateien hochladen" opens the upload dialog,
 * "Aus Tabelle übernehmen" the import dialog. Each only where it is available, the
 * group only with one of them; `run` closes the palette first.
 */
export function UploadCommandGroup(props: { readonly run: (action: () => void) => () => void }) {
  const { t } = useTranslation();
  const upload = useUpload();
  const spreadsheet = useImport();
  if (!upload.available && !spreadsheet.available) return null;
  return (
    <CommandGroup heading={t("review.palette.actions")}>
      {upload.available && (
        <CommandItem
          value="action:upload"
          keywords={[t("review.palette.upload"), t("review.palette.uploadHint")]}
          onSelect={props.run(upload.open)}
        >
          <UploadIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          <b>{t("review.palette.upload")}</b>
          <CommandItemHint>{t("review.palette.uploadHint")}</CommandItemHint>
        </CommandItem>
      )}
      {spreadsheet.available && (
        <CommandItem
          value="action:import"
          keywords={[
            t("import.palette.label"),
            spreadsheet.local ? t("import.local.palette") : t("import.palette.hint"),
          ]}
          onSelect={props.run(spreadsheet.open)}
        >
          <FileSpreadsheetIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          <b>{t("import.palette.label")}</b>
          <CommandItemHint>
            {spreadsheet.local ? t("import.local.palette") : t("import.palette.hint")}
          </CommandItemHint>
        </CommandItem>
      )}
    </CommandGroup>
  );
}
