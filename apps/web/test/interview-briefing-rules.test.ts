// The rules by which the briefing's form moves the version a save names (#1041), against a server and other admins in random order: nothing somebody else
// wrote is replaced before the page has shown or told it, nothing typed is lost, and nobody is refused for ever.
import type { InterviewBriefingVersion } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  type BriefingDraft,
  type BriefingForm,
  briefingArrived,
  briefingDraft,
  briefingEdited,
  briefingForm,
  briefingLost,
  briefingRefused,
} from "../src/features/admin/interview-briefing";

type Version = InterviewBriefingVersion;
const NOTES = ["org:a", "org:b"] as const;
const FIELDS = ["briefing", ...NOTES] as const;
type Field = (typeof FIELDS)[number];
/** A text as it is saved: a blank note is none. */
const textOf = (draft: BriefingDraft, field: Field) => {
  const text = (field === "briefing" ? draft.briefing : draft.notes[field]) ?? "";
  return field !== "briefing" && text.trim() === "" ? "" : text;
};
const version = (number: number, draft: BriefingDraft): Version =>
  ({
    version: number,
    briefing: draft.briefing,
    departmentNotes: NOTES.map((department) => ({
      department,
      note: textOf(draft, department),
    })).filter(({ note }) => note !== ""),
  }) as unknown as Version;
const write = (draft: BriefingDraft, field: Field, text: string): BriefingDraft =>
  field === "briefing"
    ? { ...draft, briefing: text }
    : { ...draft, notes: { ...draft.notes, [field]: text } };
const isSame = (one: BriefingDraft, other: BriefingDraft) =>
  FIELDS.every((field) => textOf(one, field) === textOf(other, field));

const V1 = version(1, { briefing: "alt", notes: { "org:a": "a alt" } });

describe("which version a save names", () => {
  const typed = (field: Field, text: string, from: BriefingForm = briefingForm(V1)) =>
    briefingEdited(from, (draft) => write(draft, field, text));
  const other = (number: number, field: Field, text: string, from: Version = V1) =>
    version(number, write(briefingDraft(from), field, text));

  test.each<[string, BriefingForm, Version, number]>([
    ["a draft nobody has edited follows", briefingForm(V1), other(2, "briefing", "neu"), 2],
    [
      "what somebody wrote elsewhere comes along",
      typed("briefing", "ich"),
      other(2, "org:b", "neu"),
      2,
    ],
    [
      "the same text, changed by both, stays",
      typed("briefing", "ich"),
      other(2, "briefing", "neu"),
      1,
    ],
    ["in the same way it is no conflict", typed("briefing", "neu"), other(2, "briefing", "neu"), 2],
    [
      "a note I removed and somebody changed stays",
      typed("org:a", ""),
      other(2, "org:a", "neu"),
      1,
    ],
    ["an answer that comes late moves nothing", briefingForm(other(2, "org:b", "neu")), V1, 2],
    [
      "while an answer is lost, a version that looks like the old one may be taken back",
      briefingLost(typed("briefing", "ich")),
      version(3, briefingDraft(V1)),
      1,
    ],
    [
      "and the draft itself says that it came in",
      briefingLost(typed("org:b", "ich")),
      other(2, "org:b", "ich"),
      2,
    ],
  ])("%s", (_, form, next, base) => {
    const now = briefingArrived(form, next);
    expect(now.loaded?.version).toBe(base);
    expect(now.cameIn).toBe(form.isLost && base !== 1);
    // Each version is looked at once: no text changes later, while somebody types.
    expect(briefingArrived(now, next)).toBe(now);
  });

  test("a blank note is none: that of somebody else takes its place, and one that is only open stays open", () => {
    const blank = typed("org:b", " ");
    expect(briefingArrived(blank, other(2, "org:b", "neu")).draft.notes["org:b"]).toBe("neu");
    expect(briefingArrived(blank, other(2, "briefing", "neu")).draft).toEqual({
      briefing: "neu",
      notes: { "org:a": "a alt", "org:b": " " },
    });
  });
});

test("after a refusal the draft starts from the newer version: what was typed stays, the rest is the newer text", () => {
  const form = briefingLost(
    briefingEdited(briefingForm(V1), (draft) =>
      write(write(draft, "briefing", "ich"), "org:b", "b ich"),
    ),
  );
  const next = version(5, { briefing: "neu", notes: { "org:a": "a neu" } });
  expect(briefingRefused(form, next)).toEqual({
    draft: { briefing: "ich", notes: { "org:a": "a neu", "org:b": "b ich" } },
    ...{ loaded: next, seen: next, isLost: false, cameIn: false },
  });
});

/** Mulberry32: the same seed gives the same order. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** One admin at the form, others and the network beside them. Returns what went wrong. */
function play(seed: number): string | undefined {
  const pick = random(seed);
  const versions: { readonly version: Version; readonly mine: boolean }[] = [
    { version: V1, mine: false },
  ];
  const head = () => (versions.at(-1) as (typeof versions)[number]).version;
  const push = (draft: BriefingDraft, mine: boolean) =>
    void versions.push({ version: version(head().version + 1, draft), mine });
  let form = briefingForm(V1);
  /** The texts of others the page has shown, or told in a refusal, by field. */
  const known = new Map(
    FIELDS.map((field) => [field, new Set([textOf(briefingDraft(V1), field)])]),
  );
  const show = (draft: BriefingDraft) => {
    for (const field of FIELDS) known.get(field)?.add(textOf(draft, field));
  };
  const text = () =>
    ["", " ", `t${pick(1000)}`, textOf(briefingDraft(form.loaded), "briefing")][pick(4)] ?? "";
  const field = () => FIELDS[pick(3)] as Field;
  const steps: string[] = [];
  /** Whatever comes, what was typed stays. */
  const keeps = (before: BriefingForm) => {
    for (const one of FIELDS) {
      const mine = textOf(before.draft, one);
      if (mine !== textOf(briefingDraft(before.loaded), one) && textOf(form.draft, one) !== mine)
        throw new Error(`lost ${one}`);
    }
  };
  const save = (loses: boolean, reloads: boolean): "saved" | "refused" | "lost" => {
    const before = briefingDraft(head());
    // As the server: the same texts make no version, another base is refused.
    const isAccepted = isSame(form.draft, before) || form.loaded?.version === head().version;
    if (isAccepted && !isSame(form.draft, before)) {
      for (const one of FIELDS)
        if (
          textOf(form.draft, one) !== textOf(before, one) &&
          !known.get(one)?.has(textOf(before, one))
        )
          throw new Error(`replaced ${one} „${textOf(before, one)}“ unseen`);
      push(form.draft, true);
    }
    // What one has written oneself one knows.
    show(form.draft);
    if (loses) form = briefingLost(form);
    else if (isAccepted) form = briefingForm(head());
    else if (reloads) {
      const before = form;
      form = briefingRefused(form, head());
      keeps(before);
      show(briefingDraft(head()));
    }
    return loses ? "lost" : isAccepted ? "saved" : "refused";
  };
  try {
    for (let step = 0; step < 14; step++) {
      const what = pick(8);
      if (what < 2) {
        const [one, now] = [field(), text()];
        steps.push(`type ${one} „${now}“`);
        form = briefingEdited(form, (draft) => write(draft, one, now));
      } else if (what < 4) {
        const back = versions[pick(versions.length)]?.version ?? V1;
        const next =
          pick(3) === 0 ? briefingDraft(back) : write(briefingDraft(head()), field(), text());
        steps.push(`other ${JSON.stringify(next)}`);
        if (!isSame(next, briefingDraft(head()))) push(next, false);
      } else if (what < 6) {
        // Now and then an answer that has been on its way for long.
        const next = pick(5) === 0 ? (versions[pick(versions.length)]?.version ?? V1) : head();
        const before = form;
        form = briefingArrived(form, next);
        steps.push(`load ${next.version}: ${before.loaded?.version} → ${form.loaded?.version}`);
        show(form.draft);
        keeps(before);
      } else {
        const [loses, reloads] = [pick(3) === 0, pick(4) !== 0];
        steps.push(`save ${loses} ${reloads}: ${save(loses, reloads)}`);
      }
    }
    // Everybody else has gone home and the network holds.
    let refusals = 0;
    while (save(false, true) === "refused") if (++refusals > 2) throw new Error("refused for ever");
  } catch (error) {
    return `${seed}: ${(error as Error).message}\n${steps.join("\n")}`;
  }
  return undefined;
}

test("in whatever order things happen, nothing of somebody else is replaced unseen", () => {
  const wrong = Array.from({ length: 20_000 }, (_, seed) => play(seed)).filter(
    (one) => one !== undefined,
  );
  expect(wrong.slice(0, 2)).toEqual([]);
});
