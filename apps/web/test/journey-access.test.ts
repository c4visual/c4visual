// The journey header's entry into the process editor (`journeyEditAccess`, the ProcessEntry
// design): the same access as the process editor page, with the open proposal's author and its
// interview flag. A keyuser reads an interview proposal, their own included, with
// reason `interview`; an Expert amends it (ADR-0017).
import type { Process } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { journeyEditAccess } from "../src/features/process-journey/journey-access";
import { findElement } from "../src/features/views/names";
import { compiledExample } from "./example";
import { session } from "./helpers";

const model = (await compiledExample()).model;

function process(key: string): Process {
  const element = findElement(model, key);
  if (element?.kind !== "process") throw new Error(`no process ${key}`);
  return element;
}

const O2C = process("process:o2c");
const P2P = process("process:p2p");
const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EINKAUF_KEYUSER = session({ role: "keyuser", departments: ["org:einkauf"] });
const own = (user: typeof VERTRIEB_KEYUSER) => ({ author: user.user.id, interview: false });

describe("the journey header's entry", () => {
  test("a keyuser on their own proposal edits; on an interview proposal reads, reason interview", () => {
    expect(
      journeyEditAccess({
        session: VERTRIEB_KEYUSER,
        ref: "proposal/12",
        process: O2C,
        model,
        proposal: own(VERTRIEB_KEYUSER),
      }),
    ).toEqual({ writable: true });
    // The interview flag decides, not the author: also with the author known, it reads.
    for (const author of [VERTRIEB_KEYUSER.user.id, null]) {
      expect(
        journeyEditAccess({
          session: VERTRIEB_KEYUSER,
          ref: "proposal/12",
          process: O2C,
          model,
          proposal: { author, interview: true },
        }),
      ).toEqual({ writable: false, reason: "interview" });
    }
    // A process without BPMN: its new diagram's path lies in the keyuser's folder too.
    expect(
      journeyEditAccess({
        session: EINKAUF_KEYUSER,
        ref: "proposal/12",
        process: P2P,
        model,
        proposal: { author: EINKAUF_KEYUSER.user.id, interview: true },
      }),
    ).toEqual({ writable: false, reason: "interview" });
  });

  test("an Expert amends an interview proposal; another department reads first by role", () => {
    expect(
      journeyEditAccess({
        session: session({ role: "expert" }),
        ref: "proposal/12",
        process: O2C,
        model,
        proposal: { author: undefined, interview: true },
      }),
    ).toEqual({ writable: true });
    expect(
      journeyEditAccess({
        session: EINKAUF_KEYUSER,
        ref: "proposal/12",
        process: O2C,
        model,
        proposal: { author: null, interview: true },
      }),
    ).toEqual({ writable: false, reason: "department" });
  });
});
