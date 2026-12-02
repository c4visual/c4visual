import { Trans } from "react-i18next";

/**
 * Visible exit advice, referenced by the actual Monaco text inputs. `short` is the editor status
 * line's version where the editor is narrower than 1200px: the key alone, so the
 * line does not wrap; the full advice stays the inputs' description.
 */
export function EditorTabHint(props: {
  readonly id?: string;
  readonly className?: string;
  readonly short?: boolean;
}) {
  return (
    <span id={props.id} className={props.className} aria-hidden={props.short ? true : undefined}>
      <Trans
        i18nKey={props.short ? "editor.status.tabFocusShort" : "editor.status.tabFocus"}
        components={{ key: <span className="font-mono" /> }}
      />
    </span>
  );
}
