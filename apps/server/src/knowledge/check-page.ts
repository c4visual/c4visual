import type { KnowledgeBatchRefusal } from "@c4visual/api-contract";
import { picturesIn } from "@c4visual/markdown";
import { checkMarkdown, MAX_PARTS } from "@c4visual/markdown/parse";

// The check of one page from outside (ADR-0053 §3): what the server requires of every text, whoever prepared it. Runs in the
// worker of `page-checker.ts`, because some short texts keep every Markdown parser busy for minutes.

export interface PageTexts {
  readonly text: string;
}

export interface CheckedPage {
  /** What is not in the subset, or not cleaned; the first one is enough to refuse. */
  readonly problem?: Pick<KnowledgeBatchRefusal, "code" | "line">;
  /** The addresses of the pictures the text shows. */
  readonly pictures: readonly string[];
}

export function checkPage({ text }: PageTexts): CheckedPage {
  const { tree, problems } = checkMarkdown(text, { maxParts: MAX_PARTS, pageLinks: true });
  const [first] = problems;
  if (first !== undefined || tree === null) {
    const { code, line } = first ?? { code: "parts" as const };
    return {
      problem: { code: `markdown-${code}`, ...(line === undefined ? {} : { line }) },
      pictures: [],
    };
  }
  return { pictures: picturesIn(tree) };
}
