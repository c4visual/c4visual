import { refKind } from "@c4visual/api-contract";

/** Of the section „Wissen“, for the links that lead to it (`#knowledge`). */
export const KNOWLEDGE_ID = "knowledge";

/** Whether a version shows the install's sources at all (ADR-0053 §8). */
export const hasKnowledgeSources = (ref: string) => refKind(ref) !== "demo";
