/** Lines of the server's form (pino): one JSON object each, `level` 30, 40 or 50. */
export interface Log {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

/**
 * Codes, numbers and names of errors only: what a file or a page says never stands in the log, and an error's
 * message may quote it.
 */
export function createLog(write: (line: string) => void): Log {
  const at = (level: number) => (details: object, message: string) =>
    write(`${JSON.stringify({ level, time: Date.now(), ...details, msg: message })}\n`);
  return { info: at(30), warn: at(40), error: at(50) };
}

/** What the log may say about an error: its name and code. */
export function errorName(error: unknown): { readonly error: string; readonly code?: string } {
  if (!(error instanceof Error)) return { error: "unknown" };
  const { code } = error as { readonly code?: unknown };
  return { error: error.name, ...(typeof code === "string" ? { code } : {}) };
}
