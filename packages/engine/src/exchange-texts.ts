import { exchangeNames } from "@c4visual/bpmn";
import { exchangeTexts as exchangeInSource, type TextPlace } from "@c4visual/dsl";
import type { FileSet } from "@c4visual/model";

/**
 * A workspace with other words: each text that people read in a `.c4v` file and each name in a `.bpmn` file replaced by what `exchange` answers, `undefined` leaves it. A text is told by its
 * place in the syntax tree or by its attribute. Ids, codes of a field, addresses and physical names stay. The value of a property and a technology are texts too, though some of them mean something to the rules (`approved`, `Microsoft SQL Server`): whoever
 * exchanges them changes findings. A comment is handed over as `comment`, line by line. Documents and `c4visual.json` are not touched.
 *
 * @throws Error for a `.c4v` file with a syntax error
 */
export function exchangeTexts(
  files: FileSet,
  exchange: (text: string, file: string, place: TextPlace | "drawing") => string | undefined,
): FileSet {
  return new Map(
    [...files].map(([path, content]) => {
      if (path.endsWith(".c4v"))
        return [
          path,
          exchangeInSource(path, content, (text, place) => exchange(text, path, place)),
        ];
      if (path.endsWith(".bpmn"))
        return [
          path,
          exchangeNames(content, (text, place) =>
            exchange(text, path, place === "name" ? "drawing" : place),
          ),
        ];
      return [path, content];
    }),
  );
}
