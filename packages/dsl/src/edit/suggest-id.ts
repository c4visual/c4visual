// `suggestId` (ADR-0022): the id a planner gives a new declaration that came without one. It lives
// in `@c4visual/model` (compiler-free, on `DSL_RESERVED_WORDS`), so the server's spreadsheet import
// suggests the same ids without the compiler; the planners take it from here.

export {
  SUGGESTED_ID_MAX_LENGTH,
  suggestId,
  suggestionCandidates,
  type TakenIds,
} from "@c4visual/model";
