import { WorkspaceError } from "../errors";

export const HEADS = "refs/heads/";
export const TAGS = "refs/tags/";
/** A clone's remote-tracking branches, `refs/remotes/<remote>/<branch>`. */
export const REMOTES = "refs/remotes/";
/** Kept heads of closed branches (e.g. `refs/archive/proposal/7`); never listed as branches. */
export const ARCHIVE = "refs/archive/";
/**
 * The read-only demo company beside real data (ADR-0035), e.g. `refs/demo/main`: neither branches
 * nor tags, so no branch write, push or mirror refspec reaches them.
 */
export const DEMO = "refs/demo/";

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** True for a full, lowercase hexadecimal object id (SHA-1 or SHA-256). */
export function isObjectId(value: string): boolean {
  return OBJECT_ID.test(value);
}

export function assertObjectId(value: string, what: string): string {
  if (!isObjectId(value)) {
    throw new WorkspaceError("invalid-commit-id", `${what} is not a full object id: ${value}`, {
      value,
    });
  }
  return value;
}

/** Ids of the empty tree, which git knows without storing it, by object id length. */
const EMPTY_TREE: Readonly<Record<number, string>> = {
  40: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  64: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
};

/** The empty tree's id in the hash algorithm of `like` (SHA-1 or SHA-256). */
export function emptyTreeId(like: string): string {
  const id = EMPTY_TREE[like.length];
  if (id === undefined) throw new Error(`Not an object id: ${like}`);
  return id;
}

/** The all-zero id git uses for "ref must not exist", in the length of `like`. */
export function zeroId(like: string): string {
  return "0".repeat(like.length);
}

function invalidRef(name: string, reason: string): WorkspaceError {
  return new WorkspaceError("invalid-ref", `Invalid ref name ${JSON.stringify(name)}: ${reason}`, {
    ref: name,
    reason,
  });
}

/** Characters git never takes in a ref name: space, `~ ^ : ? * [ \` (controls are checked apart). */
const REFUSED_CHARACTERS = new Set([" ", "~", "^", ":", "?", "*", "[", "\\"]);

/**
 * True when `ref` is a full ref name that `git check-ref-format <ref>` accepts, checked without a
 * git process by git's rules (git-check-ref-format(1)): at least two `/`-separated
 * components, none empty (no leading, trailing or doubled `/`), none starting with `.` or ending
 * with `.lock`; no `..`, no `@{`, not the name `@`, no trailing `.`; no control character (below
 * U+0020 or U+007F), space, `~`, `^`, `:`, `?`, `*`, `[` or `\`. When in doubt it refuses: a
 * lone UTF-16 surrogate, which has no UTF-8 bytes for git to check, is refused as well. Other
 * non-ASCII characters are fine, as git takes every byte from 0x80 on.
 */
export function isValidRefName(ref: string): boolean {
  if (ref === "@" || ref.endsWith(".") || ref.includes("..") || ref.includes("@{")) return false;
  for (const character of ref) {
    const code = character.codePointAt(0) as number;
    if (code < 0x20 || code === 0x7f || REFUSED_CHARACTERS.has(character)) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false;
  }
  const components = ref.split("/");
  return (
    components.length >= 2 &&
    components.every(
      (component) => component !== "" && !component.startsWith(".") && !component.endsWith(".lock"),
    )
  );
}

/** `ref` if git takes it as a full ref name ({@link isValidRefName}), else `invalid-ref`. */
export function checkRefName(ref: string): string {
  if (!isValidRefName(ref)) throw invalidRef(ref, "check-ref-format");
  return ref;
}

/**
 * Full ref name in `namespace` (`refs/heads/` or `refs/tags/`) for a short or full name. The result
 * still has to pass {@link checkRefName}.
 */
export function qualifyRef(name: string, namespace: typeof HEADS | typeof TAGS): string {
  if (name.startsWith("refs/")) {
    if (!name.startsWith(namespace) || name.length === namespace.length) {
      throw invalidRef(name, `not in ${namespace}`);
    }
    return name;
  }
  if (name === "" || name === "HEAD" || name.startsWith("-")) throw invalidRef(name, "reserved");
  return namespace + name;
}

/**
 * A full ref name below `refs/archive/`, the only namespace `createRef` writes. The result still
 * has to pass {@link checkRefName}.
 */
export function archiveRef(name: string): string {
  if (!name.startsWith(ARCHIVE) || name.length === ARCHIVE.length) {
    throw invalidRef(name, `not in ${ARCHIVE}`);
  }
  return name;
}

/**
 * A full ref name below `refs/demo/` with one component after it (`refs/demo/main`), the only refs
 * `createDemoRefs` writes. The result still has to pass {@link checkRefName}.
 */
export function demoRef(name: string): string {
  const rest = name.startsWith(DEMO) ? name.slice(DEMO.length) : "";
  if (rest === "" || rest.includes("/")) throw invalidRef(name, `not one name below ${DEMO}`);
  return name;
}
