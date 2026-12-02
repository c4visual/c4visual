// Test-only preload, supplied as a data URL by scripts/e2e.mjs (also for the local `pnpm demo`)
// before the production entry point. Never copied into the product image or loaded by the product's
// compose.yaml.
const FICTIONAL_KEY = "c4v-e2e-fictional-anthropic-key";
const key = process.env.ANTHROPIC_API_KEY;
const port = Number(process.env.MOCK_ANTHROPIC_PORT);
if (key !== FICTIONAL_KEY || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid isolated interview mock configuration");
}
const local = `http://127.0.0.1:${port}`;
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== "api.anthropic.com") return originalFetch(input, init);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  if (
    url.origin !== "https://api.anthropic.com" ||
    url.search ||
    url.username ||
    url.password ||
    !["/v1/messages", "/v1/messages/count_tokens"].includes(url.pathname) ||
    method !== "POST" ||
    headers.get("x-api-key") !== FICTIONAL_KEY
  )
    throw new Error("Refused unexpected Anthropic test transport");
  const target = `${local}${url.pathname}`;
  // Preserve the actual SDK request, cancellation signal and normalized production headers.
  return originalFetch(input instanceof Request ? new Request(target, input) : target, init);
};
