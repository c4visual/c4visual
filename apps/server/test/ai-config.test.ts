import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";

const base = { DATABASE_URL: "postgres://test@localhost/test", C4V_SESSION_SECRET: "s".repeat(32) };
const dir = mkdtempSync(join(tmpdir(), "c4v-ai-key-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
describe("server-only AI configuration", () => {
  test("has no key by default and reads env/file exclusively without exposing failures", () => {
    expect(loadConfig(base).ai).toEqual({ apiKey: null, defaultModel: "claude-opus-5-6" });
    expect(
      loadConfig({ ...base, ANTHROPIC_API_KEY: "test-only-key", C4V_AI_MODEL: "claude-custom" }).ai,
    ).toEqual({ apiKey: "test-only-key", defaultModel: "claude-custom" });
    const file = join(dir, "provider-secret");
    writeFileSync(file, "test-only-file-key\n");
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY_FILE: file }).ai.apiKey).toBe(
      "test-only-file-key",
    );
    for (const vars of [
      { ANTHROPIC_API_KEY_FILE: file, ANTHROPIC_API_KEY: "test-only-key" },
      { ANTHROPIC_API_KEY_FILE: join(dir, "missing-private-path") },
      { ANTHROPIC_API_KEY: "key with spaces" },
    ]) {
      try {
        loadConfig({ ...base, ...vars });
        throw new Error("expected failure");
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        expect(String(error)).not.toMatch(
          /test-only|provider-secret|missing-private-path|key with spaces/,
        );
      }
    }
    // The file is what is wrong, and the only variable that is set.
    for (const content of ["\n", "two words"]) {
      writeFileSync(file, content);
      expect(() => loadConfig({ ...base, ANTHROPIC_API_KEY_FILE: file })).toThrow(
        /ANTHROPIC_API_KEY_FILE: (?!.*two words)/,
      );
    }
  });
});
