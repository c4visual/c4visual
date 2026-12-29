import { z } from "zod";

// What the knowledge container and the server say to each other about the search by meaning (#665, ADR-0053 §10): one request that waits. It
// brings the vectors of the texts it got last and takes the next ones along, a question before anything else. As every request of the
// container it is foreign input: the server takes only what it asked for.

/** Numbers of one vector, each a whole number of one byte. */
export const KNOWLEDGE_VECTOR_BYTES = 256;

/** Texts of one answer. Passages take the model about 0.1 s each, and a question waits for those that are being worked on. */
export const KNOWLEDGE_TEXTS_MAX = 8;

const TextId = z.string().regex(/^[0-9a-z-]{1,40}$/);

export const KnowledgeTextsRequest = z.strictObject({
  /** Only `ready` gets a text. `memory`: too little for the model; `busy`: a file is being read; `broken`: the model does not work. */
  model: z.enum(["ready", "memory", "busy", "broken"]),
  /** Numbers that are all 0: the model cannot do anything with this text. */
  done: z
    .array(z.strictObject({ id: TextId, vector: z.string().regex(/^[A-Za-z0-9+/]{342}==$/) }))
    .max(KNOWLEDGE_TEXTS_MAX),
});

export type KnowledgeTextsRequest = z.infer<typeof KnowledgeTextsRequest>;

export const KnowledgeTexts = z.object({
  texts: z
    .array(z.object({ id: TextId, kind: z.enum(["question", "passage"]), text: z.string() }))
    .max(KNOWLEDGE_TEXTS_MAX),
});

export type KnowledgeTexts = z.infer<typeof KnowledgeTexts>;
