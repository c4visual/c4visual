import { z } from "zod";
import { ResourceId } from "./api-tokens";
import { IsoDateTime } from "./primitives";
import { DepartmentId } from "./role-mappings";
import { UserRole } from "./roles";

// Local accounts (ADR-0038): people an admin creates in the app, for an install without a company
// login. They sign in with a user name and a password; their roles are direct role assignments
// like any other person's. Admins only, from a login session only (ADR-0024).

/** `C4V_LOCAL_ACCOUNTS`: `auto` (the default) is on exactly while no OIDC provider is configured. */
export const LOCAL_ACCOUNT_SETTINGS = ["auto", "true", "false"] as const;

export const LocalAccountSetting = z.enum(LOCAL_ACCOUNT_SETTINGS);

export type LocalAccountSetting = z.infer<typeof LocalAccountSetting>;

/** Whether local accounts are on: the setting, and for `auto` whether OIDC is configured. */
export function localAccountsEnabled(setting: LocalAccountSetting, oidcConfigured: boolean) {
  return setting === "auto" ? !oidcConfigured : setting === "true";
}

/**
 * A local account's user name: 2 to 64 lower-case letters, digits, `.`, `_`, `-` or `@`, starting
 * and ending with a letter or digit (`anna.weber`, `a.weber@example.com`). The sign-in lower-cases
 * and trims what was typed, so `Anna.Weber` signs in as `anna.weber`.
 */
export const LocalAccountUsername = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9._@-]{0,62}[a-z0-9])$/,
    "must be 2-64 characters: a-z 0-9 . _ - @, starting and ending with a letter or digit",
  );

export type LocalAccountUsername = z.infer<typeof LocalAccountUsername>;

/** The user name as the sign-in looks an account up: trimmed and lower-cased. */
export function normalizeLocalUsername(typed: string): string {
  return typed.trim().toLowerCase();
}

/** A person's name as the app shows it, trimmed, 1-200 characters. */
export const LocalAccountDisplayName = z.string().trim().min(1).max(200);

/** Shortest password of a local account (ADR-0038: length, no composition rules). */
export const LOCAL_PASSWORD_MIN = 12;

/** Longest password of a local account. */
export const LOCAL_PASSWORD_MAX = 256;

/**
 * Why a new password is refused (ADR-0038, current NIST guidance: length and a check against
 * known-bad choices, no composition rules, no forced rotation): shorter than
 * `LOCAL_PASSWORD_MIN` characters, longer than `LOCAL_PASSWORD_MAX`, the user name itself, one of
 * the most common passwords (`common`), or the password it replaces (`unchanged`).
 */
export const PASSWORD_PROBLEMS = [
  "too_short",
  "too_long",
  "is_username",
  "common",
  "unchanged",
] as const;

export const PasswordProblem = z.enum(PASSWORD_PROBLEMS);

export type PasswordProblem = z.infer<typeof PasswordProblem>;

/** `details` of `invalid_password`. */
export const InvalidPasswordDetails = z.object({ reason: PasswordProblem });

export type InvalidPasswordDetails = z.infer<typeof InvalidPasswordDetails>;

/**
 * The most common passwords of 12 characters and more, lower case (shorter ones fail the length
 * rule anyway). Compared without case. A small built-in list on purpose (ADR-0038): no download,
 * no request to another service.
 */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  "000000000000",
  "111111111111",
  "112233445566",
  "123123123123",
  "123412341234",
  "1234567890-=",
  "123456789000",
  "123456789012",
  "1234567890123",
  "12345678901234",
  "123456789012345",
  "1234567890123456",
  "1234567890qwe",
  "1234567890qwerty",
  "123456789abc",
  "123456789qwe",
  "123456abcdef",
  "1q2w3e4r5t6y",
  "1q2w3e4r5t6y7u",
  "1q2w3e4r5t6y7u8i",
  "1q2w3e4r5t6y7u8i9o0p",
  "1qaz2wsx3edc",
  "1qaz2wsx3edc4rfv",
  "987654321098",
  "abcd12345678",
  "abcdef123456",
  "abcdefghijkl",
  "abcdefghijklmnop",
  "abcdefghijklmnopqrstuvwxyz",
  "administrator",
  "administrator1",
  "administrator123",
  "adminadminadmin",
  "adminpassword",
  "aaaaaaaaaaaa",
  "asdfghjkl123",
  "asdfghjklqwe",
  "asdfghjkl;'\\",
  "c4visual1234",
  "c4visualc4visual",
  "changeme1234",
  "changemechangeme",
  "changemenow1",
  "correcthorsebatterystaple",
  "correct horse battery staple",
  "geheimgeheim",
  "hallohallo123",
  "hallo1234567",
  "iloveyou1234",
  "iloveyouiloveyou",
  "letmein12345",
  "letmeinletmein",
  "passw0rd1234",
  "passwort1234",
  "passwort12345",
  "passwort123456",
  "passwortpasswort",
  "password1234",
  "password12345",
  "password123456",
  "password1234567",
  "password12345678",
  "password123456789",
  "passwordpassword",
  "p@ssw0rd1234",
  "p@ssword1234",
  "qazwsxedcrfv",
  "qazwsxedcrfvtgb",
  "qwer1234asdf",
  "qwerty123456",
  "qwerty1234567",
  "qwertyqwerty",
  "qwertyuiop12",
  "qwertyuiop123",
  "qwertyuiop1234",
  "qwertyuiopas",
  "qwertyuiopasdf",
  "qwertyuiopasdfgh",
  "qwertyuiopasdfghjkl",
  "qwertyuiopasdfghjklzxcvbnm",
  "qwertz123456",
  "qwertzuiop12",
  "qwertzuiop123",
  "qwertzuiopasdf",
  "qwertzuiopasdfghjkl",
  "sommer202412",
  "testtesttest",
  "test12345678",
  "trustno1trustno1",
  "welcome12345",
  "welcome123456",
  "welcomewelcome",
  "willkommen12",
  "willkommen123",
  "willkommen1234",
  "zaq12wsxcde3",
  "zxcvbnm12345",
  "zxcvbnmasdfg",
]);

/** One short block (1 to 4 characters) repeated to the end: `abababababab`, `000000000000`. */
function isRepeatedBlock(text: string): boolean {
  for (let size = 1; size <= 4; size += 1) {
    const block = text.slice(0, size);
    if (block.repeat(Math.ceil(text.length / size)).slice(0, text.length) === text) return true;
  }
  return false;
}

/**
 * The first rule a new password breaks, or `undefined` when it is fine. `username` is the
 * account's user name (compared without case), `current` the password it replaces when the caller
 * knows it. Length counts characters as the user typed them (code points), not bytes.
 */
export function passwordProblem(
  password: string,
  username: string,
  current?: string,
): PasswordProblem | undefined {
  const length = [...password].length;
  if (length < LOCAL_PASSWORD_MIN) return "too_short";
  if (length > LOCAL_PASSWORD_MAX) return "too_long";
  const lower = password.toLowerCase();
  if (lower === username.toLowerCase()) return "is_username";
  if (COMMON_PASSWORDS.has(lower) || isRepeatedBlock(lower)) return "common";
  if (current !== undefined && password === current) return "unchanged";
  return undefined;
}

/** A password field of a request: any text up to 1024 characters; the rules are the server's. */
const PasswordField = z.string().min(1).max(1024);

/** One direct role of an account, as "Direkte Rollen" lists it. */
export const LocalAccountRole = z.object({
  role: UserRole,
  department: z.string().nullable(),
});

export type LocalAccountRole = z.infer<typeof LocalAccountRole>;

/**
 * A local account as the admins' page lists it: never the password or its hash. `roles` are the
 * person's direct role assignments (role, then department). `mustChangePassword`: the account
 * holds a one-time password (new, or after a reset) that the person replaces at the next
 * sign-in. `disabled`: it cannot sign in. `lastLoginAt` `null`: never signed in (only such an
 * account can be deleted).
 */
export const LocalAccount = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  roles: z.array(LocalAccountRole),
  createdAt: IsoDateTime,
  lastLoginAt: IsoDateTime.nullable(),
  disabled: z.boolean(),
  mustChangePassword: z.boolean(),
});

export type LocalAccount = z.infer<typeof LocalAccount>;

/**
 * Answer of `listLocalAccounts`. `enabled`: local accounts can sign in and be managed (`setting`
 * with `oidc`, see `localAccountsEnabled`); while it is off the list is empty and the page
 * explains the setting. `accounts` sorted by user name.
 */
export const LocalAccountsResponse = z.object({
  enabled: z.boolean(),
  setting: LocalAccountSetting,
  /** An OIDC provider is configured (the company login). */
  oidc: z.boolean(),
  accounts: z.array(LocalAccount),
});

export type LocalAccountsResponse = z.infer<typeof LocalAccountsResponse>;

/**
 * Body of `createLocalAccount`: the user name, the person's name, an optional email (display
 * only) and the first role, with the department rule of the role assignments (a `keyuser` names
 * its department, every other role none). A taken user name is `conflict`.
 */
export const CreateLocalAccountRequest = z
  .strictObject({
    username: LocalAccountUsername,
    displayName: LocalAccountDisplayName,
    email: z.email().max(320).nullish(),
    role: UserRole,
    department: DepartmentId.nullish(),
  })
  .refine((body) => (body.role === "keyuser") === (body.department != null), {
    path: ["department"],
    message: "is required for keyuser accounts and not allowed for other roles",
  });

export type CreateLocalAccountRequest = z.infer<typeof CreateLocalAccountRequest>;

/**
 * Answer of `createLocalAccount` and `resetLocalAccountPassword`: the account and its one-time
 * password, which no later answer repeats. The person replaces it at the next sign-in.
 */
export const LocalAccountPassword = z.object({
  account: LocalAccount,
  password: z.string().min(LOCAL_PASSWORD_MIN),
});

export type LocalAccountPassword = z.infer<typeof LocalAccountPassword>;

/** Path params of the routes of one local account: the user id (an unknown one is `not_found`). */
export const LocalAccountParams = z.strictObject({ id: ResourceId });

export type LocalAccountParams = z.infer<typeof LocalAccountParams>;

/**
 * Body of `changePassword` (Konto · Passwort ändern): the current password and the new one, which
 * follows the password rules (`passwordProblem`, else `invalid_password`).
 */
export const ChangePasswordRequest = z.strictObject({
  currentPassword: PasswordField,
  newPassword: PasswordField,
});

export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

/**
 * Body of `loginWithNewPassword`: the sign-in of an account that holds a one-time password, with
 * the password that replaces it.
 */
export const LoginWithNewPasswordRequest = z.strictObject({
  username: z.string().min(1).max(256),
  password: PasswordField,
  newPassword: PasswordField,
});

export type LoginWithNewPasswordRequest = z.infer<typeof LoginWithNewPasswordRequest>;

/** What a `local-account` audit event did (never a password). */
export const LOCAL_ACCOUNT_ACTIONS = [
  "create",
  "password-reset",
  "disable",
  "enable",
  "delete",
  "password-change",
] as const;

export const LocalAccountAction = z.enum(LOCAL_ACCOUNT_ACTIONS);

export type LocalAccountAction = z.infer<typeof LocalAccountAction>;
