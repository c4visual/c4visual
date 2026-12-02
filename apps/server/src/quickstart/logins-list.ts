import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CreateLocalAccountRequest,
  normalizeLocalUsername,
  passwordProblem,
  type UserRole,
} from "@c4visual/api-contract";

// The quick start's list of logins (`C4V_QUICKSTART_LOGINS`), read by config.ts at
// startup; quickstart-logins.ts creates them on a demo load. The `quickstart` service of
// compose.quickstart.yaml writes `logins.tsv` and one `login-<user name>` per login beside it.

/** One login of the quick start's list, with the password the `quickstart` service printed. */
export interface QuickStartLogin {
  readonly username: string;
  readonly role: UserRole;
  /** The KeyUser's department; `null` for every other role. */
  readonly department: string | null;
  readonly displayName: string;
  readonly password: string;
}

/** A login of `logins.tsv` before its password is read. */
export type ListedLogin = Omit<QuickStartLogin, "password">;

/**
 * The logins of `logins.tsv`, one per line: user name, role, department (`-` for none), the
 * person's name and the role as the quick start's log prints it, separated by tabs. Each is an
 * account an admin could create ("Konto anlegen": `CreateLocalAccountRequest`), named once.
 *
 * @throws Error naming the line, never its content beyond the user name
 */
export function parseQuickStartLogins(text: string): ListedLogin[] {
  const logins: ListedLogin[] = [];
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  for (const [index, line] of lines.entries()) {
    if (line.trim() === "") continue;
    const fields = line.split("\t");
    const [username, role, department, displayName] = fields;
    const parsed =
      fields.length === 5 && fields.every((field) => field !== "")
        ? CreateLocalAccountRequest.safeParse({
            username,
            displayName,
            role,
            ...(department === "-" ? {} : { department }),
          })
        : undefined;
    if (parsed === undefined || !parsed.success) {
      throw new Error(
        `line ${index + 1} is not a login (user name, role, department or -, name, role text, separated by tabs)`,
      );
    }
    const login = parsed.data;
    if (logins.some((other) => other.username === login.username)) {
      throw new Error(`${login.username} is listed twice`);
    }
    logins.push({
      username: login.username,
      role: login.role,
      department: login.department ?? null,
      displayName: login.displayName,
    });
  }
  return logins;
}

/**
 * The quick start's list at `file` with each login's password, read from `login-<user name>`
 * beside it. Every password keeps the password rules (`passwordProblem`), and no login takes the
 * bootstrap admin's user name (`adminUsername`), which signs in first.
 *
 * @throws Error that names neither the path nor a password
 */
export function readQuickStartLogins(
  file: string,
  adminUsername: string | null,
): QuickStartLogin[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error("cannot read the list of logins");
  }
  return parseQuickStartLogins(text).map((login) => {
    if (adminUsername !== null && normalizeLocalUsername(adminUsername) === login.username) {
      throw new Error(`${login.username} is the local admin's user name`);
    }
    let password: string;
    try {
      password = readFileSync(join(dirname(file), `login-${login.username}`), "utf8").trim();
    } catch {
      throw new Error(`cannot read the password of ${login.username}`);
    }
    const problem = passwordProblem(password, login.username);
    if (problem !== undefined) {
      throw new Error(`the password of ${login.username} breaks a password rule (${problem})`);
    }
    return { ...login, password };
  });
}
