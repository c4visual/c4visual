import { isDeepStrictEqual } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { INTERVIEW_TOOL_LIMITS } from "@c4visual/mcp";
import type { KnownBudgetUsage } from "./budget-request.ts";
import type { InterviewAnthropicProblem } from "./interview-anthropic.ts";

export const INTERVIEW_ANTHROPIC_RESPONSE_BYTES = 16 * 1024 * 1024;

interface BlockState {
  readonly type: string;
  readonly id?: string;
  readonly name?: string;
  readonly initialInput?: unknown;
  raw: string;
  closed: boolean;
}
const safeCounter = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/**
 * Whether a tool input stays inside the interview tools' depth and node limits
 * (`INTERVIEW_TOOL_LIMITS`, the root at depth 0). The tool refuses a larger input anyway; kept in
 * the provider history, a deeper one would make every later request of the interview unbuildable
 * (`freezeBudgetRequest` copies at most 64 levels), so the response is refused before it is kept.
 */
function boundedInput(value: unknown): boolean {
  let nodes = 0;
  const visit = (item: unknown, depth: number): boolean => {
    if (++nodes > INTERVIEW_TOOL_LIMITS.nodes || depth > INTERVIEW_TOOL_LIMITS.depth) return false;
    if (item === null || typeof item !== "object") return true;
    for (const child of Array.isArray(item) ? item : Object.values(item))
      if (!visit(child, depth + 1)) return false;
    return true;
  };
  return object(value) && visit(value, 0);
}
/**
 * Whether a response value holds a NUL character, in a string or an object key. The message is
 * kept in the session's `jsonb` content, where PostgreSQL holds none: such a response is refused
 * before it is kept, instead of failing its publication as a storage outage.
 */
function holdsNul(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(holdsNul);
  return Object.entries(value).some(([key, item]) => key.includes("\u0000") || holdsNul(item));
}
const STOPS = new Set([
  "end_turn",
  "tool_use",
  "refusal",
  "max_tokens",
  "stop_sequence",
  "pause_turn",
  // The answer missed the request's JSON schema (Claude Opus 5.6): never used, but billed.
  "schema_enforcement_failed",
]);
/** SDK-native events plus bounded application validation state, never an alternate SSE parser. */
export class InterviewAnthropicStream {
  private readonly byteLimit: number;
  constructor(byteLimit = INTERVIEW_ANTHROPIC_RESPONSE_BYTES) {
    this.byteLimit = byteLimit;
  }
  private readonly blocks = new Map<number, BlockState>();
  private readonly ids = new Set<string>();
  private started = false;
  private stopped = false;
  private terminal = false;
  private counters: KnownBudgetUsage | undefined;
  private usageValid = true;
  private stopReason: string | null = null;
  private bytes = 0;
  problem: InterviewAnthropicProblem | undefined;

  /** Continue observing invalid content so valid final usage can still settle its reservation. */
  observe(event: Anthropic.RawMessageStreamEvent): void {
    try {
      this.accumulate(event);
    } catch {
      this.problem ??= "invalid_response";
      this.usageValid = false;
    }
  }
  private accumulate(event: Anthropic.RawMessageStreamEvent): void {
    if (event.type === "message_start") {
      if (this.started || this.stopped) {
        this.problem = "invalid_response";
        this.usageValid = false;
        return;
      }
      this.started = true;
      const u = event.message.usage;
      const input = u.input_tokens;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheCreation = u.cache_creation_input_tokens ?? 0;
      if (
        !safeCounter(input) ||
        !safeCounter(u.output_tokens) ||
        !safeCounter(cacheRead) ||
        !safeCounter(cacheCreation)
      )
        this.usageValid = false;
      else
        this.counters = {
          inputTokens: input,
          outputTokens: u.output_tokens,
          cacheReadInputTokens: cacheRead,
          cacheCreationInputTokens: cacheCreation,
        };
      if (
        event.message.type !== "message" ||
        event.message.role !== "assistant" ||
        !event.message.id ||
        event.message.content.length !== 0
      )
        this.problem = "invalid_response";
      return;
    }
    if (!this.started || this.stopped) {
      this.problem = "invalid_response";
      this.usageValid = false;
      return;
    }
    if (event.type === "content_block_start") {
      const block = event.content_block;
      this.bytes += Buffer.byteLength(JSON.stringify(block));
      if (this.overflow) this.problem = "invalid_response";
      if (
        this.terminal ||
        !Number.isSafeInteger(event.index) ||
        event.index !== this.blocks.size ||
        this.blocks.has(event.index)
      ) {
        this.problem = "invalid_response";
        return;
      }
      if (!["text", "thinking", "redacted_thinking", "tool_use"].includes(block.type)) {
        this.problem = "invalid_response";
        return;
      }
      if (block.type === "tool_use") {
        if (
          typeof block.id !== "string" ||
          block.id.length === 0 ||
          block.id.length > 200 ||
          /\s/.test(block.id) ||
          this.ids.has(block.id) ||
          typeof block.name !== "string" ||
          !/^[A-Za-z0-9_-]{1,64}$/.test(block.name) ||
          !object(block.input)
        )
          this.problem = "invalid_tool_input";
        this.ids.add(block.id);
        this.blocks.set(event.index, {
          type: block.type,
          id: block.id,
          name: block.name,
          initialInput: block.input,
          raw: "",
          closed: false,
        });
      } else this.blocks.set(event.index, { type: block.type, raw: "", closed: false });
      return;
    }
    if (event.type === "content_block_delta") {
      const block = this.blocks.get(event.index);
      if (!block || block.closed || this.terminal) {
        this.problem = "invalid_response";
        return;
      }
      if (event.delta.type === "input_json_delta") {
        if (block.type !== "tool_use" || typeof event.delta.partial_json !== "string") {
          this.problem = "invalid_tool_input";
          return;
        }
        block.raw += event.delta.partial_json;
        this.bytes += Buffer.byteLength(event.delta.partial_json);
      } else if (event.delta.type === "text_delta") {
        // A NUL is refused here already, so no text of this response is delivered after it.
        if (block.type !== "text" || event.delta.text.includes("\u0000"))
          this.problem = "invalid_response";
        this.bytes += Buffer.byteLength(event.delta.text);
      } else if (event.delta.type === "thinking_delta") {
        if (block.type !== "thinking") this.problem = "invalid_response";
        this.bytes += Buffer.byteLength(event.delta.thinking);
      } else if (event.delta.type === "signature_delta") {
        if (block.type !== "thinking") this.problem = "invalid_response";
        this.bytes += Buffer.byteLength(event.delta.signature);
      } else this.problem = "invalid_response";
      if (this.bytes > this.byteLimit) this.problem = "invalid_response";
      return;
    }
    if (event.type === "content_block_stop") {
      const block = this.blocks.get(event.index);
      if (!block || block.closed || this.terminal) this.problem = "invalid_response";
      else block.closed = true;
      return;
    }
    if (event.type === "message_delta") {
      const reason = event.delta.stop_reason;
      if (!this.counters || !safeCounter(event.usage.output_tokens)) {
        this.usageValid = false;
        return;
      }
      const input = event.usage.input_tokens ?? this.counters.inputTokens;
      const read = event.usage.cache_read_input_tokens ?? this.counters.cacheReadInputTokens;
      const created =
        event.usage.cache_creation_input_tokens ?? this.counters.cacheCreationInputTokens;
      if (![input, read, created].every(safeCounter)) {
        this.usageValid = false;
        return;
      }
      this.counters = {
        inputTokens: input,
        cacheReadInputTokens: read,
        cacheCreationInputTokens: created,
        outputTokens: event.usage.output_tokens,
      };
      if (typeof reason === "string" && STOPS.has(reason)) {
        this.terminal = true;
        this.stopReason = reason;
      } else if (reason !== null && reason !== undefined) {
        this.problem = "unsupported_stop";
        this.usageValid = false;
      }
      return;
    }
    if (event.type === "message_stop") {
      this.stopped = true;
      if (!this.terminal || [...this.blocks.values()].some((block) => !block.closed))
        this.problem ??= "incomplete_response";
    }
  }
  canEmitText(index: number): boolean {
    return this.problem === undefined && this.blocks.get(index)?.type === "text";
  }
  get inputProblem(): InterviewAnthropicProblem | undefined {
    for (const block of this.blocks.values()) {
      if (block.type !== "tool_use") continue;
      try {
        const input: unknown = block.raw.length === 0 ? block.initialInput : JSON.parse(block.raw);
        if (!boundedInput(input)) return "invalid_tool_input";
      } catch {
        return "invalid_tool_input";
      }
    }
    return undefined;
  }
  get overflow(): boolean {
    return this.bytes > this.byteLimit;
  }
  get usage(): KnownBudgetUsage | undefined {
    if (!this.started || !this.stopped || !this.terminal || !this.usageValid || !this.counters)
      return undefined;
    const sum = Object.values(this.counters).reduce((a, b) => a + b, 0);
    return Number.isSafeInteger(sum) ? { ...this.counters } : undefined;
  }
  accept(message: Anthropic.Message): InterviewAnthropicProblem | undefined {
    if (!this.stopped || !this.terminal || !this.usage)
      return this.problem ?? "incomplete_response";
    if (this.stopReason === "refusal") return "refusal";
    if (this.stopReason === "max_tokens") return "max_tokens";
    if (this.stopReason === "schema_enforcement_failed") return "invalid_response";
    if (this.problem) return this.problem;
    if (message.stop_reason !== this.stopReason || message.content.length !== this.blocks.size)
      return "invalid_response";
    let tools = 0;
    for (const [index, block] of this.blocks) {
      const native = message.content[index];
      if (!native || !block.closed || native.type !== block.type) return "invalid_response";
      if (native.type === "tool_use") {
        tools++;
        if (native.id !== block.id || native.name !== block.name) return "invalid_tool_input";
        try {
          // A start event's input is itself complete parsed JSON when no input deltas follow.
          const parsed: unknown =
            block.raw.length === 0 ? block.initialInput : JSON.parse(block.raw);
          if (!boundedInput(parsed) || !isDeepStrictEqual(parsed, native.input))
            return "invalid_tool_input";
        } catch {
          return "invalid_tool_input";
        }
        if (holdsNul(native.input)) return "invalid_tool_input";
      } else if (holdsNul(native)) return "invalid_response";
    }
    if (this.stopReason === "tool_use") return tools > 0 ? undefined : "invalid_response";
    return this.stopReason === "end_turn" && tools === 0 ? undefined : "unsupported_stop";
  }
}
