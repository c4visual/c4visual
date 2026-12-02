import { createHash } from "node:crypto";
import { AiSettings } from "@c4visual/api-contract";

export type BudgetJson =
  | null
  | boolean
  | number
  | string
  | readonly BudgetJson[]
  | { readonly [key: string]: BudgetJson };
/** Opaque actual request JSON, not an SDK request builder; the provider adapter supplies it. */
export interface FrozenBudgetRequest {
  readonly [key: string]: BudgetJson;
  readonly model: string;
  /** Complete output allowance, including thinking. */
  readonly max_tokens: number;
}
export interface FrozenBudgetCall {
  readonly request: FrozenBudgetRequest;
  readonly hash: string;
}
/** The provider counter must inspect this exact frozen body; it never supplies cache discounts. */
export type CountBudgetTokens = (request: FrozenBudgetRequest) => Promise<number>;

function copy(value: unknown, depth = 0, remaining = { nodes: 1_000_000 }): BudgetJson {
  if (depth > 64 || --remaining.nodes < 0) throw new Error("Invalid budget request JSON");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value))
    return Object.freeze(value.map((item) => copy(item, depth + 1, remaining)));
  if (
    typeof value !== "object" ||
    value === null ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw new Error("Invalid budget request JSON");
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, copy(item, depth + 1, remaining)]),
    ),
  );
}
function canonical(value: BudgetJson): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null)
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Readonly<Record<string, BudgetJson>>)[key] as BudgetJson)}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}
/** Preserve actual field/array order; canonicalization is ONLY for the separate hash. No raw body is persisted. */
export function freezeBudgetRequest(value: unknown): FrozenBudgetCall {
  const request = copy(value);
  if (request === null || typeof request !== "object" || Array.isArray(request))
    throw new Error("Invalid budget request JSON");
  const body = request as Readonly<Record<string, BudgetJson>>;
  if (
    !AiSettings.shape.model.safeParse(body.model).success ||
    !AiSettings.shape.maxOutputTokens.safeParse(body.max_tokens).success
  )
    throw new Error("Invalid budget request policy");
  return {
    request: body as FrozenBudgetRequest,
    hash: createHash("sha256").update(canonical(request)).digest("hex"),
  };
}
/** Disjoint provider-reported categories; output includes thinking. Adapters must provide complete final usage. */
export interface KnownBudgetUsage {
  readonly inputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly outputTokens: number;
}
export function usageTokens(usage: KnownBudgetUsage): number {
  const values = [
    usage.inputTokens,
    usage.cacheReadInputTokens,
    usage.cacheCreationInputTokens,
    usage.outputTokens,
  ];
  if (
    !values.every((value) => Number.isSafeInteger(value) && value >= 0) ||
    !Number.isSafeInteger(values.reduce((sum, value) => sum + value, 0))
  )
    throw new Error("Invalid budget usage");
  return values.reduce((sum, value) => sum + value, 0);
}
