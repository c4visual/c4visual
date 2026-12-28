import type { MailKind, WaitingKind } from "@c4visual/api-contract";
import { getResources, type Locale, type LocaleResources } from "@c4visual/i18n";

// What a notification mail says (ADR-0036 "Content"): the `mail` section of the `ui` namespace
// (packages/i18n), in the recipient's language. Plain text plus a simple HTML part: who did what,
// the proposal's number and title, one link to the review page, and a footer that says why the
// mail came and where to turn it off. Nothing of the workspace, no diff, and of a comment at
// most its first 200 characters.

type MailTexts = LocaleResources["ui"]["mail"];

/** Characters of a comment a mail quotes at most. */
export const MAIL_EXCERPT_LENGTH = 200;

/** Why the recipient gets the mail: the footer's sentence. */
export type MailReason = "review" | "department" | "activity" | "interview";

/** One line of a digest: who did what, and the start of the comment it is about. */
export interface DigestItem {
  readonly kind: MailKind;
  /** A `review-requested` for the KeyUsers of a department: the document waits for their approval (ADR-0051). */
  readonly approval?: boolean;
  /** The acting user's display name; `null`: unknown ("Jemand"). */
  readonly actor: string | null;
  /** The comment's text as stored; `null`: none, or the comment is deleted. */
  readonly comment: string | null;
}

export interface DigestInput {
  readonly locale: Locale;
  /** The company's name (`C4V_BRAND_NAME`), else "C4visual". */
  readonly product: string;
  readonly recipient: string | null;
  /** `title` `null`: an admin redacted it; the mail then says so, as the app does. */
  readonly proposal: { readonly number: number; readonly title: string | null };
  /** Oldest first; at least one. */
  readonly items: readonly DigestItem[];
  /** The review page (or, for an interview participant, the interview's proposal page). */
  readonly url: string;
  /** Konto → "Benachrichtigungen". */
  readonly settingsUrl: string;
  readonly reason: MailReason;
}

export interface RenderedMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** i18next's `{{name}}` interpolation, for the server's own renderer. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** One line of text: control characters and line breaks become single spaces. */
function oneLine(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters become spaces
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
}

/** The first {@link MAIL_EXCERPT_LENGTH} characters of a comment, as one line; "…" when cut. */
export function commentExcerpt(body: string): string {
  const characters = [...oneLine(body)];
  if (characters.length <= MAIL_EXCERPT_LENGTH) return characters.join("");
  return `${characters.slice(0, MAIL_EXCERPT_LENGTH).join("").trimEnd()}…`;
}

function page(locale: Locale, paragraphs: readonly string[]): string {
  return [
    "<!doctype html>",
    `<html lang="${locale}">`,
    '<head><meta charset="utf-8"></head>',
    '<body style="font-family: sans-serif; font-size: 14px; line-height: 1.5;">',
    ...paragraphs,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** The mail of one person about one proposal: every queued event of the digest window. */
export function renderDigest(input: DigestInput): RenderedMail {
  const texts: MailTexts = getResources(input.locale, "ui").mail;
  const redacted = input.proposal.title === null;
  const values = {
    product: input.product,
    number: input.proposal.number,
    title: oneLine(input.proposal.title ?? ""),
  };
  const greeting =
    input.recipient === null
      ? texts.greetingNoName
      : fill(texts.greeting, { name: oneLine(input.recipient) });
  const one = input.items.length === 1;
  const intro = fill(
    redacted
      ? one
        ? texts.introRedacted_one
        : texts.introRedacted_other
      : one
        ? texts.intro_one
        : texts.intro_other,
    { ...values, count: input.items.length },
  );
  const lines = input.items.map((item) => ({
    sentence: fill(item.approval === true ? texts.approval : texts.event[item.kind], {
      actor: item.actor === null ? texts.someone : oneLine(item.actor),
    }),
    excerpt: item.comment === null || item.comment === "" ? null : commentExcerpt(item.comment),
  }));
  const footer = fill(texts.footer[input.reason], values);

  const text = [
    greeting,
    "",
    intro,
    "",
    ...lines.flatMap(({ sentence, excerpt }) =>
      excerpt === null ? [`- ${sentence}`] : [`- ${sentence}`, `  > ${excerpt}`],
    ),
    "",
    `${texts.link}: ${input.url}`,
    "",
    "-- ",
    footer,
    input.settingsUrl,
    "",
  ].join("\n");

  const html = page(input.locale, [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    "<ul>",
    ...lines.map(({ sentence, excerpt }) =>
      excerpt === null
        ? `<li>${escapeHtml(sentence)}</li>`
        : `<li>${escapeHtml(sentence)}<br><q>${escapeHtml(excerpt)}</q></li>`,
    ),
    "</ul>",
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
    `<p style="font-size: 12px;">${escapeHtml(footer)} <a href="${escapeHtml(input.settingsUrl)}">${escapeHtml(input.settingsUrl)}</a></p>`,
  ]);

  return {
    subject: fill(redacted ? texts.subjectRedacted : texts.subject, values),
    text,
    html,
  };
}

/** Who did what to how many proposals of an import. */
export interface ImportMailLine {
  readonly kind: "review-requested" | "review-conflict" | "merged" | "declined";
  /** As {@link DigestItem.approval}. */
  readonly approval?: boolean;
  /** The acting user's display name; `null`: unknown ("Jemand"). */
  readonly actor: string | null;
  readonly count: number;
}

/** What a mail about the proposals of a Word import says (ADR-0036 update 2026-12-27): numbers, no titles. */
export interface ImportMailInput {
  readonly locale: Locale;
  readonly product: string;
  readonly recipient: string | null;
  /** At least one. */
  readonly lines: readonly ImportMailLine[];
  /** The list of proposals, filtered by the import. */
  readonly url: string;
  readonly settingsUrl: string;
  readonly reason: MailReason;
}

/** The one mail of a person about the proposals of a Word import. */
export function renderImportMail(input: ImportMailInput): RenderedMail {
  const all: MailTexts = getResources(input.locale, "ui").mail;
  const texts = all.import;
  const values = { product: input.product };
  const toReview = input.lines
    .filter(({ kind }) => kind === "review-requested" || kind === "review-conflict")
    .reduce((sum, { count }) => sum + count, 0);
  const subject =
    toReview === 0
      ? texts.subject
      : toReview === 1
        ? texts.subjectReview_one
        : texts.subjectReview_other;
  const greeting =
    input.recipient === null
      ? all.greetingNoName
      : fill(all.greeting, { name: oneLine(input.recipient) });
  const intro = toReview === 0 ? texts.intro : texts.introReview;
  const sentences = input.lines.map(({ kind, approval, actor, count }) => {
    const sentence = approval === true ? texts.approval : texts.event[kind];
    return fill(count === 1 ? sentence.one : sentence.other, {
      actor: actor === null ? all.someone : oneLine(actor),
      count,
    });
  });
  const footer = fill(all.footer[input.reason], values);
  return {
    subject: fill(subject, { ...values, count: toReview }),
    text: [
      greeting,
      "",
      intro,
      "",
      ...sentences.map((sentence) => `- ${sentence}`),
      "",
      `${texts.link}: ${input.url}`,
      "",
      "-- ",
      footer,
      input.settingsUrl,
      "",
    ].join("\n"),
    html: page(input.locale, [
      `<p>${escapeHtml(greeting)}</p>`,
      `<p>${escapeHtml(intro)}</p>`,
      "<ul>",
      ...sentences.map((sentence) => `<li>${escapeHtml(sentence)}</li>`),
      "</ul>",
      `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
      `<p style="font-size: 12px;">${escapeHtml(footer)} <a href="${escapeHtml(input.settingsUrl)}">${escapeHtml(input.settingsUrl)}</a></p>`,
    ]),
  };
}

/** Knowledge sources can wait: one without a system (#660), one to update or decide on (#663). */
export type MailedKind = Exclude<WaitingKind, "knowledge" | "update">;

export const isMailed = (kind: WaitingKind): kind is MailedKind =>
  kind !== "knowledge" && kind !== "update";

/** The weekly summary of what waits (#573): the number of each kind, never a title, a text or a name. */
export function renderSummary(input: {
  readonly locale: Locale;
  readonly product: string;
  readonly recipient: string | null;
  /** In the order of the list; at least one. */
  readonly counts: readonly { readonly kind: MailedKind; readonly count: number }[];
  readonly url: string;
  readonly settingsUrl: string;
}): RenderedMail {
  const all: MailTexts = getResources(input.locale, "ui").mail;
  const texts = all.summary;
  const total = input.counts.reduce((sum, { count }) => sum + count, 0);
  const values = { product: input.product, count: total };
  const greeting =
    input.recipient === null
      ? all.greetingNoName
      : fill(all.greeting, { name: oneLine(input.recipient) });
  const lines = input.counts.map(({ kind, count }) =>
    fill(count === 1 ? texts.kind[kind].one : texts.kind[kind].other, { count }),
  );
  const footer = fill(texts.footer, values);
  return {
    subject: fill(total === 1 ? texts.subject_one : texts.subject_other, values),
    text: [
      greeting,
      "",
      texts.intro,
      "",
      ...lines.map((line) => `- ${line}`),
      "",
      `${texts.link}: ${input.url}`,
      "",
      "-- ",
      footer,
      input.settingsUrl,
      "",
    ].join("\n"),
    html: page(input.locale, [
      `<p>${escapeHtml(greeting)}</p>`,
      `<p>${escapeHtml(texts.intro)}</p>`,
      "<ul>",
      ...lines.map((line) => `<li>${escapeHtml(line)}</li>`),
      "</ul>",
      `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
      `<p style="font-size: 12px;">${escapeHtml(footer)} <a href="${escapeHtml(input.settingsUrl)}">${escapeHtml(input.settingsUrl)}</a></p>`,
    ]),
  };
}

/** "Testmail an mich senden": one sentence and a link to Administration → "E-Mail". */
export function renderTestMail(input: {
  readonly locale: Locale;
  readonly product: string;
  readonly url: string;
}): RenderedMail {
  const texts: MailTexts = getResources(input.locale, "ui").mail;
  const values = { product: input.product };
  const body = fill(texts.test.body, values);
  return {
    subject: fill(texts.test.subject, values),
    text: [body, "", `${texts.test.link}: ${input.url}`, ""].join("\n"),
    html: page(input.locale, [
      `<p>${escapeHtml(body)}</p>`,
      `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.test.link)}</a></p>`,
    ]),
  };
}

/** What an invitation mail says (ADR-0036, update 2026-12-11). */
export interface InvitationInput {
  readonly locale: Locale;
  readonly product: string;
  /** The invitee's display name; `null`: unknown, as for an address not signed in yet. */
  readonly recipient: string | null;
  /** The inviting Expert's or admin's display name; `null`: unknown or gone. */
  readonly inviter: string | null;
  /** The department's display name. */
  readonly department: string;
  /** Until when the invitation is valid. */
  readonly expiresAt: Date;
  /** The focus areas' labels, in the invitation's order; empty: the general interview. */
  readonly focusAreas: readonly string[];
  /** The inviter's note; at most its first {@link MAIL_EXCERPT_LENGTH} characters are quoted. */
  readonly note: string | null;
  /** My Interviews on this installation. */
  readonly url: string;
}

/** An invitation's expiry as the mail states it: date and time in UTC, named as such. */
export function invitationExpiry(locale: Locale, at: Date): string {
  const formatted = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(at);
  return `${formatted} UTC`;
}

/** The mail that tells a person about their interview invitation, with the link to sign in. */
export function renderInvitation(input: InvitationInput): RenderedMail {
  const texts = getResources(input.locale, "ui").mail.invitation;
  const all: MailTexts = getResources(input.locale, "ui").mail;
  const values = {
    product: input.product,
    department: oneLine(input.department),
    inviter: input.inviter === null ? "" : oneLine(input.inviter),
    date: invitationExpiry(input.locale, input.expiresAt),
  };
  const greeting =
    input.recipient === null
      ? all.greetingNoName
      : fill(all.greeting, { name: oneLine(input.recipient) });
  const intro = fill(input.inviter === null ? texts.introNoInviter : texts.intro, values);
  const focus =
    input.focusAreas.length === 0
      ? null
      : fill(texts.focus, { areas: input.focusAreas.map(oneLine).join(", ") });
  const note = input.note === null || input.note.trim() === "" ? null : commentExcerpt(input.note);
  const signIn = fill(texts.signIn, values);
  const footer = fill(texts.footer, values);
  const text = [
    greeting,
    "",
    intro,
    ...(focus === null ? [] : ["", focus]),
    ...(note === null ? [] : ["", `${texts.note}`, `  > ${note}`]),
    "",
    signIn,
    `${texts.link}: ${input.url}`,
    "",
    "-- ",
    footer,
    "",
  ].join("\n");
  const html = page(input.locale, [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    ...(focus === null ? [] : [`<p>${escapeHtml(focus)}</p>`]),
    ...(note === null ? [] : [`<p>${escapeHtml(texts.note)}<br><q>${escapeHtml(note)}</q></p>`]),
    `<p>${escapeHtml(signIn)}</p>`,
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
    `<p style="font-size: 12px;">${escapeHtml(footer)}</p>`,
  ]);
  return { subject: fill(texts.subject, values), text, html };
}

/** A score as the app shows it: one decimal, in the locale's digits. */
function scoreText(locale: Locale, score: number): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(score);
}

/** What the mail of a scheduled value stream report says (#398): never the report's text. */
export interface ValueStreamReportMailInput {
  readonly locale: Locale;
  readonly product: string;
  readonly recipient: string | null;
  /** The value stream's display name. */
  readonly name: string;
  /** The maturity score at the report's commit; `null`: not assessable. */
  readonly score: number | null;
  /** The score of the stream's report before it; `null`: none, or not assessable then. */
  readonly previousScore: number | null;
  /** The process map of the value stream on `main`. */
  readonly url: string;
  /** Konto → "Benachrichtigungen". */
  readonly settingsUrl: string;
}

/** „Wertstrom-Bericht verfügbar“: the stream, the score and its change, one link. */
export function renderValueStreamReportAvailable(input: ValueStreamReportMailInput): RenderedMail {
  const all: MailTexts = getResources(input.locale, "ui").mail;
  const texts = all.valueStreamReport.available;
  const values = { product: input.product, name: oneLine(input.name) };
  const greeting =
    input.recipient === null
      ? all.greetingNoName
      : fill(all.greeting, { name: oneLine(input.recipient) });
  const intro = fill(texts.intro, values);
  let score: string;
  if (input.score === null) score = texts.noScore;
  else {
    // The change as the two rounded scores show it, so the mail adds up with the app.
    const shown = Math.round(input.score * 10) / 10;
    const before = input.previousScore === null ? null : Math.round(input.previousScore * 10) / 10;
    const change = before === null ? null : Math.round((shown - before) * 10) / 10;
    const trend =
      change === null
        ? texts.trendNone
        : change === 0
          ? texts.trendSame
          : fill(texts.trendChange, {
              change: new Intl.NumberFormat(input.locale, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
                signDisplay: "exceptZero",
              }).format(change),
            });
    score = fill(texts.score, { score: scoreText(input.locale, shown), trend });
  }
  const footer = fill(texts.footer, values);
  const text = [
    greeting,
    "",
    intro,
    score,
    "",
    `${texts.link}: ${input.url}`,
    "",
    "-- ",
    footer,
    input.settingsUrl,
    "",
  ].join("\n");
  const html = page(input.locale, [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}<br>${escapeHtml(score)}</p>`,
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
    `<p style="font-size: 12px;">${escapeHtml(footer)} <a href="${escapeHtml(input.settingsUrl)}">${escapeHtml(input.settingsUrl)}</a></p>`,
  ]);
  return { subject: fill(texts.subject, values), text, html };
}

/** The token limit that made the schedule skip a report. */
export type ReportSkipReason = "report" | "report_month" | "month";

/** „Bericht übersprungen: Budget erschöpft“, to the admins, at most once a week each. */
export function renderValueStreamReportSkipped(input: {
  readonly locale: Locale;
  readonly product: string;
  readonly recipient: string | null;
  readonly name: string;
  readonly reason: ReportSkipReason;
  /** Administration → KI-Assistent. */
  readonly url: string;
  readonly settingsUrl: string;
}): RenderedMail {
  const all: MailTexts = getResources(input.locale, "ui").mail;
  const texts = all.valueStreamReport.skipped;
  const values = { product: input.product, name: oneLine(input.name) };
  const greeting =
    input.recipient === null
      ? all.greetingNoName
      : fill(all.greeting, { name: oneLine(input.recipient) });
  const intro = fill(texts.intro, { ...values, reason: texts.reason[input.reason] });
  const footer = fill(texts.footer, values);
  const text = [
    greeting,
    "",
    intro,
    "",
    texts.more,
    "",
    `${texts.link}: ${input.url}`,
    "",
    "-- ",
    footer,
    input.settingsUrl,
    "",
  ].join("\n");
  const html = page(input.locale, [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<p>${escapeHtml(texts.more)}</p>`,
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(texts.link)}</a></p>`,
    `<p style="font-size: 12px;">${escapeHtml(footer)} <a href="${escapeHtml(input.settingsUrl)}">${escapeHtml(input.settingsUrl)}</a></p>`,
  ]);
  return { subject: fill(texts.subject, values), text, html };
}
