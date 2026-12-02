/**
 * Long technical texts in a table with fixed column shares („long ids wrapping after a
 * dot“): a `<wbr>` after each separator, so a narrow column wraps there and nowhere else.
 */
import { Fragment } from "react";

function Breaks(props: { readonly parts: readonly string[] }) {
  return props.parts.map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text
    <Fragment key={index}>
      {part}
      {index < props.parts.length - 1 && <wbr />}
    </Fragment>
  ));
}

/** A long id that may wrap after each dot: „RECHNUNGSKOPF.<wbr>RECHNUNG_NR“. */
export function DotBreaks(props: { readonly text: string }) {
  return <Breaks parts={props.text.split(/(?<=\.)/)} />;
}

/** A source location that may wrap after each slash and dot: „catalog/<wbr>masterdata.<wbr>c4v:4“. */
export function PathBreaks(props: { readonly text: string }) {
  return <Breaks parts={props.text.split(/(?<=[./])/)} />;
}
