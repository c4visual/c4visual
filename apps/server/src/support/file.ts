import type { SupportLog } from "./log.ts";
import { Shown, type SupportWord } from "./shown.ts";

// How the support file is written (ADR-0056). It takes `Shown` alone.

/** Parts beside each other, each of some words: `[[connected], [version, 0.6.7]]` reads "connected, version 0.6.7". */
export type Said = readonly (readonly Shown[])[];
export interface Row {
  readonly label: SupportWord;
  readonly says: Said;
}
export interface Section {
  readonly title: SupportWord;
  readonly rows: readonly Row[];
}

const LABEL_WIDTH = 25;
const LINE_WIDTH = 100;

const join = (says: Said) =>
  says
    .filter((words) => words.length > 0)
    .map((words) => words.join(" "))
    .join(", ");

/** Breaks a long list at its commas. */
function wrapped(text: string): string {
  const lines = [""];
  for (const part of text.split(/(?<=,) /)) {
    const last = lines.at(-1) as string;
    if (last !== "" && LABEL_WIDTH + last.length + part.length > LINE_WIDTH) lines.push(part);
    else lines[lines.length - 1] = last === "" ? part : `${last} ${part}`;
  }
  return lines.join(`\n${" ".repeat(LABEL_WIDTH)}`);
}

const rowText = ({ label, says }: Row) =>
  `  ${String(Shown.word(label)).padEnd(LABEL_WIDTH - 2)}${wrapped(join(says))}`;

const sectionText = ({ title, rows }: Section) =>
  [String(Shown.word(title)), ...rows.map(rowText)].join("\n");

function logText(log: SupportLog | null, since: Shown | undefined): string {
  if (log === null)
    return `${Shown.word("WARNINGS AND ERRORS")}\n  ${Shown.word("not known here")}`;
  const { entries, lines, leftOut, others } = log.found;
  const word = Shown.word;
  const head = join([
    [word("kinds"), Shown.count(entries.length)],
    [word("lines"), Shown.count(lines)],
    ...(leftOut > 0 ? [[word("lines left out"), Shown.count(leftOut)]] : []),
    ...(others > 0 ? [[word("other lines"), Shown.count(others)]] : []),
    [word("newest first")],
  ]);
  const texts = entries.map(({ level, message, details, precision, first, last, times }) => {
    const [from, to] = [Shown.time(first, precision), Shown.time(last, precision)].map(String);
    const when = from === to ? to : `${from} to ${to}`;
    const about = details.length === 0 ? "" : `\n      ${join(details.map((one) => [one]))}`;
    return `  ${when}  ${word(level)}  ${Shown.count(times)} x  ${message}${about}`;
  });
  const title = [
    word("WARNINGS AND ERRORS"),
    ...(since === undefined ? [] : [word("since"), since]),
  ];
  return [
    `${title.join(" ")} (${head})`,
    ...(texts.length === 0 ? [`  ${word("none")}`] : texts),
  ].join("\n");
}

/** The whole file; without a log it says that none was looked at. */
export function supportText(
  made: Date,
  sections: readonly Section[],
  log: SupportLog | null,
  since?: Date,
): string {
  return `${[
    [
      "C4visual support file (format 1)",
      `Made ${Shown.time(made)} UTC. All times are UTC.`,
      "It has no names, addresses, texts or files of the company. It says which parts of C4visual are used,",
      "how large the disk and the memory are, how many emails and reading jobs for knowledge sources wait,",
      "and when something failed. Read it before you pass it on.",
    ].join("\n"),
    ...sections.map(sectionText),
    logText(log, since === undefined ? undefined : Shown.time(since)),
  ].join("\n\n")}\n`;
}

export const supportFileName = (made: Date) => `c4visual-support-${Shown.time(made, "day")}.txt`;
