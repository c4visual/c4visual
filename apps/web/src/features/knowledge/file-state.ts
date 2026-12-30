import type { KnowledgeFile } from "@c4visual/api-contract";
import type { QueueState } from "./file-queue";

// What stands at a file of a prepared state, and what may be done with the state: decided here once for the row, the button and the page (#946). Two things make
// it up: what the server has of the file, and what this page still wants to send in its place.

type Row = Pick<KnowledgeFile, "name" | "status" | "reason">;

/** Something is there that comes into use with the state: read, a file of pictures only, or one that stays as it is. */
export const isUsable = ({ status }: Pick<KnowledgeFile, "status">): boolean =>
  status === "read" || status === "no-text" || status === "kept";

/** The server waits for it: it never came, or not as a whole. */
export const isMissing = ({ status, reason }: Pick<KnowledgeFile, "status" | "reason">): boolean =>
  status === "waiting" || (reason === "needed-again" && status !== "left-out");

/** Another one of the name was sent and not taken, so the one before is still there. */
export const isFormer = (file: Pick<KnowledgeFile, "status" | "reason">): boolean =>
  isUsable(file) && file.reason !== null;

/** The page has the file and will send it by itself. */
export const willGo = (file: Row, { here, problems, pending }: QueueState): boolean =>
  here.has(file.name) &&
  !problems.has(file.name) &&
  file.status !== "reading" &&
  (pending.has(file.name) || (isMissing(file) && !isUsable(file)));

/**
 * The file was read, and this page has another one for its place, or the same one for another reading. Also one that could not be sent: the person decides about it.
 * Until then the state is not used, or the one before would come into use without a word.
 */
export const isToBeReplaced = (file: Row, { pending }: QueueState): boolean =>
  isUsable(file) && pending.has(file.name);
