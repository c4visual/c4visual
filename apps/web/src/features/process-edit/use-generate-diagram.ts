import type { FileSet, OrgKey, ProcessKey } from "@c4visual/model";
import { useCallback, useEffect, useRef, useState } from "react";
import { generateDiagram, generationRefusal } from "./generate-diagram";
import type { NewDiagram } from "./new-diagram";

export interface GeneratedDiagram {
  readonly commit: string;
  readonly diagram: NewDiagram;
}

/** Head and permission fences apply before publishing a worker answer. A finished preview keeps its CAS base. */
export function useGenerateDiagram(options: {
  readonly identity: string;
  readonly enabled: boolean;
  readonly commit: string | undefined;
  readonly files: FileSet | undefined;
  readonly process: ProcessKey;
  readonly department: OrgKey | undefined;
}) {
  const latest = useRef(options);
  latest.current = options;
  const identity = useRef(options.identity);
  const running = useRef<AbortController | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<ReturnType<typeof generationRefusal> | "failed">();
  const [generated, setGenerated] = useState<GeneratedDiagram>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a head move aborts planning while a finished preview keeps its CAS base.
  useEffect(() => {
    running.current?.abort();
    running.current = undefined;
    setPending(false);
    setRefusal(undefined);
    if (!options.enabled || identity.current !== options.identity) setGenerated(undefined);
    identity.current = options.identity;
    return () => running.current?.abort();
  }, [options.identity, options.enabled, options.commit]);
  const generate = useCallback(async () => {
    const source = latest.current;
    if (
      running.current !== undefined ||
      !source.enabled ||
      source.files === undefined ||
      source.commit === undefined ||
      source.department === undefined
    )
      return;
    const controller = new AbortController();
    running.current = controller;
    setPending(true);
    setRefusal(undefined);
    try {
      const result = await generateDiagram(
        { files: source.files, process: source.process, department: source.department },
        controller.signal,
      );
      const current = latest.current;
      if (
        controller.signal.aborted ||
        !current.enabled ||
        current.identity !== source.identity ||
        current.commit !== source.commit
      )
        return;
      if (result.ok) setGenerated({ commit: source.commit, diagram: result.diagram });
      else setRefusal(generationRefusal(result));
    } catch {
      if (!controller.signal.aborted) setRefusal("failed");
    } finally {
      if (running.current === controller) {
        running.current = undefined;
        setPending(false);
      }
    }
  }, []);
  const discard = useCallback(() => setGenerated(undefined), []);
  return { generated, pending, refusal, generate, discard };
}
