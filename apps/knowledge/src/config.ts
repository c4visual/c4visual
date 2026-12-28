import { readFileSync } from "node:fs";
import {
  buildInfoProblems,
  KNOWLEDGE_TOKEN_MIN_LENGTH,
  readBuildInfo,
} from "@c4visual/api-contract";
import packageJson from "../../../package.json" with { type: "json" };

/** All the container knows: where the server is, and how it proves who it is. Never log it. */
export interface KnowledgeContainerConfig {
  readonly serverUrl: string;
  /** `null`: none is set, so nothing can work; the container says so instead of ending. */
  readonly token: string | null;
  /** Sent with every request; the server compares it with its own. */
  readonly version: string;
}

export class ConfigError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  ${issue}`).join("\n")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

const TOKEN = new RegExp(`^[!-~]{${KNOWLEDGE_TOKEN_MIN_LENGTH},1024}$`);

/** @throws ConfigError naming the variables, never their values */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
): KnowledgeContainerConfig {
  const issues: string[] = [];
  const value = (name: string) => env[name]?.trim() || undefined;

  let serverUrl = "";
  const address = value("C4V_KNOWLEDGE_SERVER_URL");
  if (address === undefined) {
    issues.push(
      "C4V_KNOWLEDGE_SERVER_URL: is required, the server's address as this container reaches it",
    );
  } else if (!isOrigin(address)) {
    issues.push("C4V_KNOWLEDGE_SERVER_URL: must be an http(s) address without a path");
  } else serverUrl = new URL(address).origin;

  let token = value("C4V_KNOWLEDGE_TOKEN") ?? null;
  const file = value("C4V_KNOWLEDGE_TOKEN_FILE");
  if (token !== null && file !== undefined) {
    issues.push(
      "C4V_KNOWLEDGE_TOKEN_FILE: configure only one of C4V_KNOWLEDGE_TOKEN and C4V_KNOWLEDGE_TOKEN_FILE",
    );
  } else if (file !== undefined) {
    try {
      token = readFileSync(file, "utf8").trim();
    } catch {
      issues.push("C4V_KNOWLEDGE_TOKEN_FILE: cannot read the token file");
    }
  }
  if (token !== null && !TOKEN.test(token)) {
    const name = file === undefined ? "C4V_KNOWLEDGE_TOKEN" : "C4V_KNOWLEDGE_TOKEN_FILE";
    issues.push(
      `${name}: must be at least ${KNOWLEDGE_TOKEN_MIN_LENGTH} characters without spaces`,
    );
  }

  const build = { C4V_VERSION: value("C4V_VERSION"), C4V_COMMIT: value("C4V_COMMIT") };
  issues.push(...buildInfoProblems(build, packageJson.version));
  if (issues.length > 0) throw new ConfigError(issues);
  return { serverUrl, token, version: readBuildInfo(build, packageJson.version).version };
}

function isOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.pathname === "/" &&
    !/[?#]/.test(value) &&
    url.username === "" &&
    url.password === ""
  );
}
