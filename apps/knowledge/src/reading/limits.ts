import { readFileSync } from "node:fs";

const MIB = 1024 * 1024;
/** Where the kernel says how much memory the container may use (cgroup v2, then v1). */
const LIMIT_FILES = ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"];
/** Without a limit of its own a container is treated as one with this much. */
const WITHOUT_LIMIT = 1024 * MIB;
/** The part of it that the process of one file may use; the rest is for the program itself. */
const SHARE = 0.6;

/** The most memory a process that reads a file may use, from the container's own limit. */
export const readingMemory = (read?: (file: string) => string): number =>
  Math.floor((containerMemory(read) ?? WITHOUT_LIMIT) * SHARE);

/** What the container may use, `null` without a limit. */
export function containerMemory(
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
): number | null {
  for (const file of LIMIT_FILES) {
    try {
      const limit = Number(read(file).trim());
      // v1 writes a huge number for "none", v2 the word "max".
      if (Number.isFinite(limit) && limit > 0 && limit < 2 ** 50) return limit;
    } catch {
      // The other one, or no container at all.
    }
  }
  return null;
}
