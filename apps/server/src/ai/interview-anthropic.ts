import Anthropic from "@anthropic-ai/sdk";
import {
  AI_PROVIDER_FAILURES,
  type AiConnectionCheckRequest,
  type AiProviderFailure,
} from "@c4visual/api-contract";
import type { FrozenBudgetRequest, KnownBudgetUsage } from "./budget-request.ts";
import {
  INTERVIEW_ANTHROPIC_RESPONSE_BYTES,
  InterviewAnthropicStream,
} from "./interview-anthropic-stream.ts";

export type InterviewAnthropicProblem =
  | "api_key_missing"
  | "invalid_request"
  | "timeout"
  | "aborted"
  /** A provider failure no class fits (none is known); the classes are `AiProviderFailure`. */
  | "provider_error"
  | Exclude<AiProviderFailure, "timeout">
  | "incomplete_response"
  | "invalid_response"
  | "invalid_tool_input"
  | "refusal"
  | "max_tokens"
  | "unsupported_stop"
  | "text_delivery_failed";
export interface InterviewAnthropicResult {
  readonly message: Anthropic.Message | null;
  readonly usage?: KnownBudgetUsage;
  readonly problem?: InterviewAnthropicProblem;
}
export class InterviewAnthropicError extends Error {
  readonly problem: InterviewAnthropicProblem;
  constructor(problem: InterviewAnthropicProblem) {
    super(`Interview provider: ${problem}`);
    this.name = "InterviewAnthropicError";
    this.problem = problem;
  }
}
export interface InterviewAnthropicOptions {
  readonly apiKey: string | null;
  readonly timeoutMs?: number;
  /** Internal lower-only safety/test bound; never exceeds the fixed 16 MiB ceiling. */
  readonly responseByteLimit?: number;
  /** Internal lower-only test bound of the first retry wait; never an installation setting. */
  readonly retryBaseMs?: number;
  /** Private dependency injection for local scripted tests; never an installation endpoint setting. */
  readonly fetch?: typeof fetch;
}
const ORIGIN = "https://api.anthropic.com";
const COUNT_FIELDS = new Set([
  "model",
  "messages",
  "system",
  "tools",
  "tool_choice",
  "thinking",
  "output_config",
  "cache_control",
  "speed",
]);
const REQUEST_FIELDS = new Set([...COUNT_FIELDS, "max_tokens", "stream"]);
const NO_LOG = { debug() {}, info() {}, warn() {}, error() {} };
/**
 * Retries of one provider call: only a rate limit (429) or an overload (529, 503), and
 * only while nothing of an answer arrived. An own loop, not the SDK's `maxRetries`: that one also
 * retries 408, 409, every other 5xx and connection errors, and its waits know neither the call's
 * deadline nor that a started stream must not be replayed.
 */
export const INTERVIEW_ANTHROPIC_RETRIES = 2;
/** The wait before the first retry without a `retry-after`; the second waits twice as long. */
export const INTERVIEW_ANTHROPIC_RETRY_BASE_MS = 1_000;
/** The whole connection check ("Verbindung prüfen"): one token count, no retry. */
export const INTERVIEW_ANTHROPIC_CHECK_TIMEOUT_MS = 15_000;
const FAILURES = new Set<string>(AI_PROVIDER_FAILURES);
/** Whether a stop is one of the provider failure classes an admin can act on. */
export function isProviderFailure(problem: string | undefined): problem is AiProviderFailure {
  return problem !== undefined && FAILURES.has(problem);
}
const BY_TYPE: Readonly<Record<string, AiProviderFailure>> = {
  authentication_error: "key_refused",
  billing_error: "key_refused",
  permission_error: "key_refused",
  not_found_error: "model_unavailable",
  invalid_request_error: "request_rejected",
  rate_limit_error: "rate_limited",
  overloaded_error: "provider_unavailable",
  api_error: "provider_unavailable",
  timeout_error: "timeout",
};
/**
 * The class of an SDK error, from its typed class, then its status, then (an error event inside a
 * stream has no status) the error type. Never from a message. `undefined`: not a provider failure
 * (an abort, an error of this adapter).
 */
function failureOf(error: unknown): AiProviderFailure | undefined {
  if (error instanceof Anthropic.APIUserAbortError) return undefined;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "network";
  if (error instanceof Anthropic.AuthenticationError) return "key_refused";
  if (error instanceof Anthropic.PermissionDeniedError) return "key_refused";
  if (error instanceof Anthropic.NotFoundError) return "model_unavailable";
  if (error instanceof Anthropic.RequestTimeoutError) return "timeout";
  if (error instanceof Anthropic.RateLimitError) return "rate_limited";
  if (error instanceof Anthropic.InternalServerError) return "provider_unavailable";
  if (!(error instanceof Anthropic.APIError)) return undefined;
  const status = error.status;
  if (status === undefined) return error.type ? BY_TYPE[error.type] : undefined;
  // 402: the account cannot pay; the key's owner acts, as for a refused key.
  if (status === 402) return "key_refused";
  if (status >= 500) return "provider_unavailable";
  return status >= 400 ? "request_rejected" : undefined;
}
/** A rate limit or an overload: the only failures a retry can clear. */
function retryable(error: unknown): boolean {
  return (
    error instanceof Anthropic.RateLimitError ||
    error instanceof Anthropic.OverloadedError ||
    error instanceof Anthropic.ServiceUnavailableError
  );
}
/** The provider's `retry-after-ms` or `retry-after` (seconds or an HTTP date), in milliseconds. */
function retryAfterMs(error: unknown, now: number): number | undefined {
  if (!(error instanceof Anthropic.APIError) || !error.headers) return undefined;
  const millis = Number.parseFloat(error.headers.get("retry-after-ms") ?? "");
  if (Number.isFinite(millis) && millis >= 0) return millis;
  const header = error.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number.parseFloat(header);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}
function checkedRequest(request: FrozenBudgetRequest): Anthropic.MessageCreateParamsStreaming {
  if (
    !Object.isFrozen(request) ||
    request.stream !== true ||
    typeof request.model !== "string" ||
    !request.model ||
    !Number.isSafeInteger(request.max_tokens) ||
    request.max_tokens < 1 ||
    !Array.isArray(request.messages) ||
    request.messages.length === 0 ||
    Object.keys(request).some((key) => !REQUEST_FIELDS.has(key))
  )
    throw new InterviewAnthropicError("invalid_request");
  // Only application-defined tools. Hosted tools, fallbacks and SDK request options are not this boundary.
  if (
    request.tools !== undefined &&
    (!Array.isArray(request.tools) ||
      request.tools.some(
        (tool) =>
          typeof tool !== "object" ||
          tool === null ||
          Array.isArray(tool) ||
          (tool.type !== undefined && tool.type !== "custom") ||
          typeof tool.name !== "string" ||
          typeof tool.input_schema !== "object" ||
          tool.input_schema === null,
      ))
  )
    throw new InterviewAnthropicError("invalid_request");
  // The shared budget seam intentionally stores SDK-free JSON. This is its single checked typed edge.
  return request as unknown as Anthropic.MessageCreateParamsStreaming;
}
function untilAbort<T>(work: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new InterviewAnthropicError("aborted"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(new InterviewAnthropicError("aborted"));
    };
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(work).then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}
/** Concrete SDK boundary, not a provider abstraction or authorization/budget admission port. */
export class InterviewAnthropic {
  private readonly client: Anthropic;
  private readonly timeoutMs: number;
  private readonly responseByteLimit: number;
  private readonly retryBaseMs: number;
  constructor(options: InterviewAnthropicOptions) {
    const key = options.apiKey;
    if (typeof key !== "string" || key.trim().length === 0)
      throw new InterviewAnthropicError("api_key_missing");
    const timeoutMs = options.timeoutMs ?? 60_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
      throw new InterviewAnthropicError("invalid_request");
    this.timeoutMs = timeoutMs;
    const byteLimit = options.responseByteLimit ?? INTERVIEW_ANTHROPIC_RESPONSE_BYTES;
    if (
      !Number.isSafeInteger(byteLimit) ||
      byteLimit < 1 ||
      byteLimit > INTERVIEW_ANTHROPIC_RESPONSE_BYTES
    )
      throw new InterviewAnthropicError("invalid_request");
    this.responseByteLimit = byteLimit;
    const retryBaseMs = options.retryBaseMs ?? INTERVIEW_ANTHROPIC_RETRY_BASE_MS;
    if (
      !Number.isSafeInteger(retryBaseMs) ||
      retryBaseMs < 1 ||
      retryBaseMs > INTERVIEW_ANTHROPIC_RETRY_BASE_MS
    )
      throw new InterviewAnthropicError("invalid_request");
    this.retryBaseMs = retryBaseMs;
    const transport = options.fetch ?? globalThis.fetch;
    const trustedFetch: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        url.origin !== ORIGIN ||
        !["/v1/messages", "/v1/messages/count_tokens"].includes(url.pathname) ||
        url.search ||
        url.username ||
        url.password ||
        init?.method !== "POST"
      )
        throw new InterviewAnthropicError("invalid_request");
      // Environment defaults are normalized/merged after SDK auth. Allow only these trusted wire headers.
      const supplied = new Headers(init.headers);
      const headers = new Headers({
        accept: supplied.get("accept") ?? "application/json",
        "content-type": "application/json",
        "anthropic-version": "2026-10-21",
        "x-api-key": key,
      });
      return transport(input, { ...init, headers, redirect: "error" });
    };
    this.client = new Anthropic({
      apiKey: key,
      authToken: null,
      webhookKey: null,
      baseURL: ORIGIN,
      maxRetries: 0,
      timeout: timeoutMs,
      logLevel: "off",
      logger: NO_LOG,
      openTelemetry: { traces: false, propagation: false },
      fetch: trustedFetch,
    });
  }
  private deadline(external: AbortSignal, timeoutMs = this.timeoutMs) {
    const controller = new AbortController();
    let expired = false;
    const ends = performance.now() + timeoutMs;
    const timer = setTimeout(() => {
      expired = true;
      controller.abort();
    }, timeoutMs);
    timer.unref();
    const signal = AbortSignal.any([external, controller.signal]);
    return {
      signal,
      /** Milliseconds until the whole call's deadline. */
      remaining: () => ends - performance.now(),
      problem: (error: unknown): InterviewAnthropicProblem => {
        if (external.aborted) return "aborted";
        if (expired) return "timeout";
        if (error instanceof InterviewAnthropicError) return error.problem;
        if (error instanceof Anthropic.APIUserAbortError) return "aborted";
        return failureOf(error) ?? "provider_error";
      },
      close() {
        clearTimeout(timer);
        controller.abort();
      },
    };
  }
  /**
   * Waits before retry number `retry` (1 or 2) of a call that failed with `error`, inside the
   * call's deadline and its cancellation. `false`: no retry (not a rate limit or an overload, no
   * retry left, or the wait the provider asks for does not fit the deadline).
   */
  private async retryWait(
    error: unknown,
    retry: number,
    deadline: { readonly signal: AbortSignal; remaining(): number },
  ): Promise<boolean> {
    if (retry > INTERVIEW_ANTHROPIC_RETRIES || deadline.signal.aborted || !retryable(error))
      return false;
    const wait = retryAfterMs(error, Date.now()) ?? this.retryBaseMs * 2 ** (retry - 1);
    if (wait >= deadline.remaining()) return false;
    let timer: NodeJS.Timeout | undefined;
    try {
      await untilAbort(
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, wait);
          timer.unref();
        }),
        deadline.signal,
      );
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * "Verbindung prüfen": one token count with the configured key for `model` and `effort`,
   * shaped like an interview call (adaptive thinking, the effort) but without content of anyone.
   * It generates nothing, so it costs no output tokens and touches no interview budget. No retry:
   * the admin reads a rate limit or an overload as such. `null`: the provider accepted it.
   */
  async check(
    input: AiConnectionCheckRequest,
    signal: AbortSignal,
  ): Promise<AiProviderFailure | null> {
    const deadline = this.deadline(
      signal,
      Math.min(this.timeoutMs, INTERVIEW_ANTHROPIC_CHECK_TIMEOUT_MS),
    );
    try {
      if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
      const count = await untilAbort(
        this.client.messages.countTokens(
          {
            model: input.model,
            thinking: { type: "adaptive" },
            output_config: { effort: input.effort },
            messages: [{ role: "user", content: "Connection check." }],
          },
          { signal: deadline.signal },
        ),
        deadline.signal,
      );
      // An answer that is no count is no proof of a working connection.
      return Number.isSafeInteger(count.input_tokens) && count.input_tokens >= 0
        ? null
        : "provider_unavailable";
    } catch (error) {
      const problem = deadline.problem(error);
      // A press that was cancelled (the admin left, the server stops) reads as no answer in time.
      if (problem === "aborted") return "timeout";
      return isProviderFailure(problem) ? problem : "provider_unavailable";
    } finally {
      deadline.close();
    }
  }
  async countTokens(request: FrozenBudgetRequest, signal: AbortSignal): Promise<number> {
    const deadline = this.deadline(signal);
    try {
      checkedRequest(request);
      if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
      const projection = Object.fromEntries(
        Object.entries(request).filter(([key]) => COUNT_FIELDS.has(key)),
      ) as unknown as Anthropic.MessageCountTokensParams;
      for (let retry = 1; ; retry++) {
        // Never start a request whose rejection nobody would await.
        if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
        try {
          const count = await untilAbort(
            this.client.messages.countTokens(projection, { signal: deadline.signal }),
            deadline.signal,
          );
          if (!Number.isSafeInteger(count.input_tokens) || count.input_tokens < 0)
            throw new InterviewAnthropicError("invalid_response");
          return count.input_tokens;
        } catch (error) {
          if (!(await this.retryWait(error, retry, deadline))) throw error;
        }
      }
    } catch (error) {
      throw new InterviewAnthropicError(deadline.problem(error));
    } finally {
      deadline.close();
    }
  }
  async generate(
    request: FrozenBudgetRequest,
    options: {
      readonly signal: AbortSignal;
      readonly onText?: (delta: string) => void | Promise<void>;
    },
  ): Promise<InterviewAnthropicResult> {
    const deadline = this.deadline(options.signal);
    const guard = new InterviewAnthropicStream(this.responseByteLimit);
    let abortStream: (() => void) | undefined;
    try {
      const body = checkedRequest(request);
      if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
      // A rate limit or an overload answers before the stream starts: nothing was generated,
      // delivered or billed, so the same body is sent again. Once an event arrived, never.
      let observed = false;
      const open = () => {
        const attempt = this.client.messages.stream(body, { signal: deadline.signal });
        abortStream = () => attempt.abort();
        attempt.on("streamEvent", (event) => {
          observed = true;
          guard.observe(event);
          if (guard.overflow) attempt.abort();
        });
        return attempt;
      };
      let stream = open();
      // The iterator's listeners are registered before the request is awaited: no event is lost.
      let events = stream[Symbol.asyncIterator]();
      for (let retry = 1; ; retry++) {
        try {
          // Resolves with the response's headers; an HTTP error rejects before any event.
          const connected = stream.withResponse();
          // Awaited below; a cancellation that wins the race must not leave it unhandled.
          connected.catch(() => {});
          await untilAbort(connected, deadline.signal);
          break;
        } catch (error) {
          if (observed || !(await this.retryWait(error, retry, deadline))) throw error;
          if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
          abortStream?.();
          stream = open();
          events = stream[Symbol.asyncIterator]();
        }
      }
      for await (const event of { [Symbol.asyncIterator]: () => events }) {
        if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta" &&
          guard.canEmitText(event.index) &&
          options.onText
        ) {
          const text = event.delta.text;
          const onText = options.onText;
          try {
            await untilAbort(
              Promise.resolve().then(() => {
                if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
                return onText(text);
              }),
              deadline.signal,
            );
          } catch (error) {
            if (deadline.signal.aborted) throw error;
            throw new InterviewAnthropicError("text_delivery_failed");
          }
        }
      }
      const final = await untilAbort(stream.finalMessage(), deadline.signal);
      if (deadline.signal.aborted) throw new InterviewAnthropicError("aborted");
      const problem = guard.accept(final);
      const usage = guard.usage;
      if (problem) return { message: null, ...(usage ? { usage } : {}), problem };
      // Drop the helper-only top-level parsed_output; native content (including signatures) is untouched.
      const message: Anthropic.Message = {
        ...final,
        content: final.content.map((block) => ({ ...block })),
      };
      Reflect.deleteProperty(message, "parsed_output");
      return { message, ...(usage ? { usage } : {}) };
    } catch (error) {
      const usage = guard.usage;
      const problem =
        error instanceof SyntaxError
          ? "invalid_tool_input"
          : error instanceof Anthropic.AnthropicError &&
              !(error instanceof Anthropic.APIError) &&
              !(error instanceof Anthropic.APIUserAbortError)
            ? "incomplete_response"
            : deadline.problem(error);
      return {
        message: null,
        ...(usage ? { usage } : {}),
        problem: guard.problem ?? guard.inputProblem ?? problem,
      };
    } finally {
      abortStream?.();
      deadline.close();
    }
  }
}
