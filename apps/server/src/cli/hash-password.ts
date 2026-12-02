// Prints a hash for C4V_ADMIN_PASSWORD_HASH. Reads the password from stdin, never from argv
// (shell history):  pnpm --silent --filter @c4visual/server hash-password

import { createInterface } from "node:readline/promises";
import { hashPassword } from "../auth/password.ts";

const MIN_LENGTH = 12;

async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await prompt.question("Password (input is visible): ");
    } finally {
      prompt.close();
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks)
    .toString("utf8")
    .replace(/\r?\n$/, "");
}

const password = await readPassword();
if (password.length < MIN_LENGTH) {
  process.stderr.write(`The password must be at least ${MIN_LENGTH} characters.\n`);
  process.exit(1);
}
process.stdout.write(`${await hashPassword(password)}\n`);
