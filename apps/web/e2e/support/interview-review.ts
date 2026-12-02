// Browser-only DTO fixture. Real generated XOR/Freitext provenance and authorization are
// exercised by apps/server/test/interview-review.test.ts; these designs prove built SPA rendering.
// The approximation point is evidence of a proposal stored by an older version (no draft gets one
// now).
import type { InterviewProposalReview } from "@c4visual/api-contract";

const ID = "00000000-0000-4000-8000-000000000010";
const HEAD = "a".repeat(40);
const HASH = "a".repeat(64);
export function interviewReviewFixture(): InterviewProposalReview {
  const point = {
    kind: "approximation",
    reason: "multiple_branch_writers",
    process: "process:choice",
    split: "Choose",
    join: "Join",
    data: "data:order",
    writers: ["A", "B"],
  } as const;
  return {
    initialCommit: HEAD,
    names: {
      "process:choice": "Bestellung prüfen",
      "data:order": "Bestellung",
      "process:independent": "Getrennte Daten",
    },
    parents: {},
    steps: { "process:choice": { A: "Erster Schreiber", B: "Zweiter Schreiber" } },
    evidence: {
      confirmationHash: HASH,
      planHash: HASH,
      resultHash: HASH,
      summaries: [
        {
          op: "addRole",
          params: { department: "org:vertrieb", id: "clerk", name: "Sachbearbeitung" },
        },
        {
          op: "writeDepartmentText",
          params: { path: "departments/vertrieb/notes.c4v", mode: "create", lines: 1 },
        },
      ],
      openPoints: [
        point,
        {
          kind: "unsupported",
          reason: "loop",
          statement: "Nach Freigabe wiederholen <unverändert>",
        },
      ],
      processSummaries: [
        { process: "process:choice", tasks: 3, lanes: 1, approximate: true, openPoints: [point] },
        { process: "process:independent", tasks: 3, lanes: 1, approximate: false, openPoints: [] },
      ],
    },
    freeTextFiles: [
      {
        path: "departments/vertrieb/notes.c4v",
        text: "// Expliziter Freitext <script>never run</script>",
        truncated: true,
      },
    ],
    transcript: {
      state: "available",
      omitted: 2,
      messages: [
        {
          id: ID,
          role: "user",
          text: "Private Interview-Antwort",
          createdAt: "2026-11-09T00:00:00.000Z",
          complete: false,
          truncated: false,
        },
      ],
    },
  };
}
