import type { InterviewDraftPreview } from "@c4visual/api-contract";
import { parseBpmn } from "@c4visual/bpmn";
import { useEffect, useState } from "react";

/** Named lanes (and pools) of the draft's own drawings: by process key, then by BPMN id. */
export type InterviewLaneNames = Readonly<Record<string, Readonly<Record<string, string>>>>;

const NO_LANES: InterviewLaneNames = {};

/**
 * The lane names the draft's own drawings give (`preview.bpmn`, one drawing per process): what a
 * lane takeover of the confirmation names ("Disponent/in übernimmt die Lane „Strategischer
 * Einkauf“"). Only a lane of that very process's drawing names it; an unnamed lane, or a drawing
 * that does not parse, names nothing.
 */
export async function interviewLaneNames(
  bpmn: InterviewDraftPreview["bpmn"],
): Promise<InterviewLaneNames> {
  const parsed = await Promise.all(
    bpmn.map(async ({ process, content }) => ({ process, result: await parseBpmn(content) })),
  );
  const names: Record<string, Record<string, string>> = {};
  for (const { process, result } of parsed) {
    if (!result.ok) continue;
    const own = names[process] ?? {};
    for (const { id, name } of [...result.document.participants, ...result.document.lanes])
      if (name !== undefined && name.trim() !== "" && !Object.hasOwn(own, id)) own[id] = name;
    names[process] = own;
  }
  return names;
}

/** `interviewLaneNames` of a preview, empty until its drawings are parsed. */
export function useInterviewLaneNames(
  preview: Pick<InterviewDraftPreview, "bpmn"> | undefined,
): InterviewLaneNames {
  const [lanes, setLanes] = useState<{ readonly of: unknown; readonly names: InterviewLaneNames }>({
    of: undefined,
    names: NO_LANES,
  });
  const bpmn = preview?.bpmn;
  useEffect(() => {
    if (bpmn === undefined || bpmn.length === 0) return;
    let current = true;
    void interviewLaneNames(bpmn).then((names) => {
      if (current) setLanes({ of: bpmn, names });
    });
    return () => {
      current = false;
    };
  }, [bpmn]);
  return lanes.of === bpmn ? lanes.names : NO_LANES;
}

/** A lane's name in `lanes`, if its process's drawing names it. */
export function drawnLaneName(
  lanes: InterviewLaneNames,
  process: string,
  lane: string,
): string | undefined {
  const own = Object.hasOwn(lanes, process) ? lanes[process] : undefined;
  return own !== undefined && Object.hasOwn(own, lane) ? own[lane] : undefined;
}
