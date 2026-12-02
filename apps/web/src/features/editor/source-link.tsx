/**
 * Links from a DSL source location into the editor (docs/design/README.md, "Editor", entry
 * points): the Plex Mono `file:line` of an Expert diagnostics list or properties panel, and the
 * "Im Editor öffnen" button of the properties panel. Both open the file on the same ref and select
 * the whole range (only the cursor at its start for an empty one), also again on a second click
 * after the cursor moved (`revealState`). For an element, step or lane that is its provenance's
 * `range`, the whole declaration block up to its closing brace, not only the name that go to
 * definition selects (`selectionRange`). Imports nothing of Monaco: the
 * editor still loads only with its route.
 */
import type { SourceLocation } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { PathBreaks } from "../views/ui/breaks";
import { editorSearchAt, revealState } from "./editor-search";

/** `file:line` (1-based), as the diagnostics lists and the properties panel show it. */
function sourceLocationText(source: SourceLocation): string {
  return `${source.file}:${source.range.start.line + 1}`;
}

/**
 * The Plex Mono `file:line` as a link to that line in the editor of `currentRef`; `wrap` lets it
 * wrap after each slash and dot (a narrow table column).
 */
export function SourceLink(props: {
  readonly source: SourceLocation;
  readonly currentRef: string;
  readonly className?: string;
  readonly wrap?: boolean;
}) {
  return (
    <Link
      to="/r/$ref/editor"
      params={{ ref: props.currentRef }}
      search={editorSearchAt(props.source)}
      state={revealState}
      className={cn("font-mono text-xs no-underline hover:underline", props.className)}
    >
      {props.wrap === true ? (
        <PathBreaks text={sourceLocationText(props.source)} />
      ) : (
        sourceLocationText(props.source)
      )}
    </Link>
  );
}

/**
 * "Im Editor öffnen": the button to the same place. Primary in the properties panel (Expert and
 * Stammdaten designs), secondary in the process editor's linking panel (ProcessEdit design).
 */
export function OpenInEditorButton(props: {
  readonly source: SourceLocation;
  readonly currentRef: string;
  readonly variant?: "primary" | "secondary";
  readonly className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Button variant={props.variant ?? "primary"} className={props.className} asChild>
      <Link
        to="/r/$ref/editor"
        params={{ ref: props.currentRef }}
        search={editorSearchAt(props.source)}
        state={revealState}
        className="no-underline"
      >
        {t("editor.source.open")}
      </Link>
    </Button>
  );
}
