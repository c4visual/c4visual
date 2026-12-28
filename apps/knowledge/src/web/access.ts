import { knowledgeHostOf } from "@c4visual/api-contract";
import type { KnowledgeContainerConfig } from "../config";
import { WebClient } from "./client";
import { type Connect, straight, throughProxy } from "./connection";
import { Pace } from "./pace";

/** What a job gets to ask a site with: the hosts and the way out come from the container's own settings, never from the job. */
export interface WebAccess {
  readonly client: WebClient;
  readonly pace: Pace;
}

/** At most one request a second. */
const PAUSE_MS = 1000;

export function webAccess(
  { web, version }: Pick<KnowledgeContainerConfig, "web" | "version">,
  /** Tests hand over a connection of their own; no setting does. */
  connect: Connect = web.proxy === null ? straight() : throughProxy(web.proxy),
  pauseMs = PAUSE_MS,
): (start: string) => WebAccess {
  const contact = web.contact === null ? "" : ` (+${web.contact})`;
  /** One for each allowed host: a look and a reading may ask the same site at the same time, and it sees one reader. */
  const paces = new Map(web.hosts.map((host) => [host, new Pace({ pauseMs })]));
  return (start) => {
    const pace = paces.get(knowledgeHostOf(new URL(start)) as never) ?? new Pace({ pauseMs });
    const agent = `C4visual/${version}${contact}`;
    return { pace, client: new WebClient({ hosts: web.hosts, connect, pace, agent }) };
  };
}
