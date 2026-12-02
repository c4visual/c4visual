import { useTranslation } from "react-i18next";
import type { EditPreviewText } from "./preview-text";
import type { EditPreviewState } from "./use-edit";

/** A persistent, brief result announcer; never put interactive preview fields in a live region. */
export function PreviewStatus(props: {
  readonly state: EditPreviewState["status"];
  readonly text: EditPreviewText | undefined;
}) {
  const { t } = useTranslation();
  const message =
    props.state === "pending"
      ? t("edit.preview.calculating")
      : props.state === "ready" && props.text !== undefined
        ? [
            t("edit.preview.ready"),
            ...props.text.chips.map((chip) => chip.text),
            props.text.nothing,
          ]
            .filter(Boolean)
            .join(". ")
        : "";
  return (
    <p
      role={message === "" ? undefined : "status"}
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
      data-preview-announcement=""
    >
      {message}
    </p>
  );
}
