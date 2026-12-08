// The title and description of a proposal a push registers (ADR-0023, ADR-0024): whatever the
// commit or the push options hold, they satisfy the contract's `ProposalTitle` and
// `ProposalDescription`, so a push that git accepted can always be recorded.

/** A proposal title is one line of at most this many UTF-16 code units (`ProposalTitle`). */
export const TITLE_MAX = 120;
/** A proposal description holds at most this many (`ProposalDescription`). */
export const DESCRIPTION_MAX = 4000;

/** `text` cut to `max` UTF-16 code units, never inside a surrogate pair. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/**
 * `text` as a title: one line (each run of CR and LF a space), no NUL, trimmed and cut to a
 * title's length; `""` when nothing is left.
 */
export function titleLine(text: string): string {
  const line = text.replaceAll("\0", "").replace(/[\r\n]+/g, " ");
  return cut(line.trim(), TITLE_MAX).trim();
}

/** `text` as a description: no NUL, cut to a description's length. */
export function descriptionText(text: string): string {
  return cut(text.replaceAll("\0", ""), DESCRIPTION_MAX);
}

/**
 * The texts a pushed proposal on `branch` is registered with: `title` as {@link titleLine}, else
 * the branch's slug (cut as well, whatever the ref rules allow), and `description` as
 * {@link descriptionText}. Applied where a push derives them (`pushedTitle`) and again where the
 * plan is recorded (`ProposalService.recordPush` and the replay of a stored push intent), so an
 * intent stored before the push sanitised them is still recorded.
 */
export function pushedProposalTexts(
  branch: string,
  texts: { readonly title: string; readonly description: string },
): { readonly title: string; readonly description: string } {
  const slug = branch.startsWith("proposal/") ? branch.slice("proposal/".length) : branch;
  return {
    title: titleLine(texts.title) || titleLine(slug),
    description: descriptionText(texts.description),
  };
}
