/**
 * The diagram-change sentences with BPMN ids: in Expert mode each name in the flow sentence
 * and in the review's other-elements sentence gets its BPMN id after it in Plex Mono, styled as the
 * review's groups write it ("Auftrag prüfen Task_Pruefen → …"); Key-User and Management mode keep
 * the plain sentence. The sentences stay the strings of `diagram-names.ts` (the cut-off after
 * `NAMED_LIMIT` included): `idMarks` writes each name as a marker, `render` turns the markers back
 * into the name with its id.
 */
import { Fragment, type ReactNode } from "react";
import { type NameWriter, plainName } from "./diagram-names";

/** The BPMN id after a name, in the review's groups and these sentences (Plex Mono, muted). */
export const BPMN_ID_CLASS = "font-mono text-xs text-text-muted";

/** A private-use character around a marker's index: no name or translation carries it. */
const MARK = "";
const MARKS = new RegExp(`${MARK}(\\d+)${MARK}`);

/** How the sentences of one render write their names, and how the result is rendered. */
export interface IdMarks {
  readonly write: NameWriter;
  readonly render: (text: string) => ReactNode;
}

/**
 * Without `technical`: the names as is, the sentence as written. With it: each name becomes a
 * marker; `render` splits the sentence at the markers and writes each name with its BPMN id, only
 * the id when the name is the id (an end without a flow node).
 */
export function idMarks(technical: boolean): IdMarks {
  if (!technical) return { write: plainName, render: (text) => text };
  const names: { readonly id: string; readonly text: string }[] = [];
  return {
    write: (id, text) => {
      names.push({ id, text });
      return `${MARK}${names.length - 1}${MARK}`;
    },
    render: (text) => {
      const parts = text.split(MARKS);
      return parts.map((part, index) => {
        if (index % 2 === 0) return part;
        const name = names[Number(part)];
        if (name === undefined) return null;
        const id = <span className={BPMN_ID_CLASS}>{name.id}</span>;
        return (
          // Each marker occurs once: its index is a stable key.
          <Fragment key={`name:${part}`}>
            {name.text === name.id ? (
              id
            ) : (
              <>
                {name.text} {id}
              </>
            )}
          </Fragment>
        );
      });
    },
  };
}
