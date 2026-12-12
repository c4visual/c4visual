import { IMPORT_SHEET_KINDS, type ImportSheetKind } from "@c4visual/api-contract";
import { isLocale, type Locale } from "@c4visual/i18n";
import { isIsoDate } from "@c4visual/model";
import {
  type ExportArguments,
  type ExportOptionName,
  parseExportArguments,
} from "./export-options";
import type { Message } from "./messages";

/** The commands, in help order. */
export const COMMANDS = [
  "validate",
  "build",
  "assess",
  "export",
  "diff",
  "import",
  "init",
  "mcp",
] as const;
export type CommandName = (typeof COMMANDS)[number];

export type OptionName =
  | ExportOptionName
  | "apply"
  | "content"
  | "example"
  | "help"
  | "json"
  | "lang"
  | "maxWarnings"
  | "name"
  | "out"
  | "ref"
  | "today"
  | "version";

export interface OptionSpec {
  readonly flag: `--${string}`;
  readonly short?: `-${string}`;
  /** `<placeholder>` shown in the help; absent for boolean flags. */
  readonly value?:
    | "lang"
    | "content"
    | "date"
    | "file"
    | "id"
    | "n"
    | "name"
    | "rev"
    | "key"
    | "text"
    | "value";
  /** The value may be empty (`--prefix ""`, `--prefix=`): the dbt export's prefixes. */
  readonly empty?: true;
}

export const OPTIONS: Readonly<Record<OptionName, OptionSpec>> = {
  audience: { flag: "--audience", value: "value" },
  collapsed: { flag: "--collapsed", value: "value" },
  colorBy: { flag: "--color-by", value: "value" },
  focus: { flag: "--focus", value: "key" },
  format: { flag: "--format", value: "value" },
  grouping: { flag: "--grouping", value: "value" },
  level: { flag: "--level", value: "value" },
  measure: { flag: "--measure", value: "id" },
  metricPrefix: { flag: "--metric-prefix", value: "text", empty: true },
  parts: { flag: "--parts", value: "value" },
  prefix: { flag: "--prefix", value: "text", empty: true },
  property: { flag: "--property", value: "key" },
  report: { flag: "--report", value: "id" },
  stream: { flag: "--stream", value: "id" },
  area: { flag: "--area", value: "id" },
  system: { flag: "--system", value: "id" },
  theme: { flag: "--theme", value: "value" },
  apply: { flag: "--apply" },
  content: { flag: "--content", value: "content" },
  example: { flag: "--example" },
  help: { flag: "--help", short: "-h" },
  json: { flag: "--json" },
  lang: { flag: "--lang", value: "lang" },
  maxWarnings: { flag: "--max-warnings", value: "n" },
  name: { flag: "--name", value: "name" },
  out: { flag: "--out", short: "-o", value: "file" },
  ref: { flag: "--ref", value: "rev" },
  today: { flag: "--today", value: "date" },
  version: { flag: "--version", short: "-v" },
};

/** The options of each command, in help order. `--help` and `--version` work everywhere. */
export const COMMAND_OPTIONS: Readonly<Record<CommandName, readonly OptionName[]>> = {
  validate: ["ref", "today", "json", "maxWarnings", "lang"],
  build: ["ref", "out", "json", "maxWarnings", "lang"],
  assess: ["ref", "stream", "json", "lang"],
  export: [
    "ref",
    "format",
    "out",
    "focus",
    "audience",
    "theme",
    "level",
    "grouping",
    "parts",
    "collapsed",
    "colorBy",
    "property",
    "measure",
    "report",
    "stream",
    "area",
    "system",
    "prefix",
    "metricPrefix",
    "today",
    "lang",
  ],
  diff: ["json", "lang"],
  import: ["content", "apply", "json", "lang"],
  init: ["example", "name", "json", "lang"],
  mcp: ["ref", "lang"],
};

const GLOBAL_OPTIONS: readonly OptionName[] = ["help", "version"];

export interface CommandOptions {
  /** Parsed export-only view arguments; command defaults live in the exporter. */
  readonly exportView?: ExportArguments;
  /** `--apply` (import): write the planned changes into the folder; without it a preview only. */
  readonly apply?: true;
  /** `--content <kind>` (import): a CSV file's content kind; default: from its headers. */
  readonly content?: ImportSheetKind;
  /** `--example` (init): write the bundled Muster Fertigung example instead of the scaffold. */
  readonly example?: true;
  /** `--json`: stdout carries exactly one JSON document. */
  readonly json: boolean;
  /** `--lang de|en`. */
  readonly lang?: Locale;
  /** `--max-warnings <n>`: more warnings than this exit with code 1. */
  readonly maxWarnings?: number;
  /** `--name <name>` (init): the company's display name. */
  readonly name?: string;
  /** `--out <file>` (build); `-` is stdout. */
  readonly out?: string;
  /** `--stream <id>` (assess): only this value stream, by id or key. */
  readonly stream?: string;
  /**
   * `--ref <rev>` (validate, build, assess, mcp): read the commit `rev` (any revision git understands) from
   * the git repository at the folder argument instead of the folder's files.
   */
  readonly ref?: string;
  /**
   * `--today <YYYY-MM-DD>` (validate): the reference date of the date-relative findings of
   * the well-known properties (C4V-VAL-008, C4V-VAL-009). Absent: the current date (`CliIo.now`).
   */
  readonly today?: string;
  /**
   * `diff <base> <head>`: the two revisions it compares, as given (the positional
   * arguments before the folder). Present for `diff` only.
   */
  readonly revisions?: readonly [base: string, head: string];
  /**
   * `import <file> [folder]`: the spreadsheet as given (the positional argument before
   * the folder). Present for `import` only.
   */
  readonly file?: string;
}

export type CommandLine =
  | {
      readonly kind: "run";
      readonly command: CommandName;
      /** The folder argument as given (relative to the cwd, `/` or `\`); absent = cwd. */
      readonly dir?: string;
      readonly options: CommandOptions;
    }
  | {
      readonly kind: "help";
      readonly command?: CommandName;
      readonly lang?: Locale;
      /** No command was given: print the help on stderr and exit with code 2. */
      readonly missingCommand?: true;
    }
  | { readonly kind: "version" }
  | {
      readonly kind: "error";
      readonly error: Message;
      readonly command?: CommandName;
      /** A valid `--lang`, so even the usage error is in the chosen language. */
      readonly lang?: Locale;
    };

const BY_FLAG: ReadonlyMap<string, OptionName> = new Map(
  (Object.entries(OPTIONS) as [OptionName, OptionSpec][]).flatMap(([name, spec]) =>
    spec.short === undefined
      ? [[spec.flag, name] as const]
      : [[spec.flag, name] as const, [spec.short, name] as const],
  ),
);

/** An argument that looks like an option (`-x`, `--x`), not a value such as `-` or `-1`. */
const OPTION_LIKE = /^-[A-Za-z-]/;

export function isCommand(value: string): value is CommandName {
  return (COMMANDS as readonly string[]).includes(value);
}

/**
 * Parses the arguments after `c4visual`: `<command> [folder] [options]`, options anywhere,
 * `--opt value` or `--opt=value`, `--` ends the options. Never throws; problems come back as
 * `kind: "error"` with the first problem found (`--help` wins over them).
 */
export function parseCommandLine(argv: readonly string[]): CommandLine {
  const positionals: string[] = [];
  const given = new Map<OptionName, { readonly raw: string; readonly value?: string }>();
  let error: Message | undefined;
  const fail = (message: Message) => {
    error ??= message;
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!OPTION_LIKE.test(arg)) {
      positionals.push(arg);
      continue;
    }
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const raw = equals === -1 ? arg : arg.slice(0, equals);
    const name = BY_FLAG.get(raw);
    if (name === undefined || (equals !== -1 && OPTIONS[name].value === undefined)) {
      fail({ key: "cli.error.unknownOption", params: { option: arg } });
      continue;
    }
    if (OPTIONS[name].value === undefined) {
      given.set(name, { raw });
      continue;
    }
    let value: string | undefined;
    if (equals !== -1) {
      value = arg.slice(equals + 1);
    } else {
      const next = argv[index + 1];
      if (next !== undefined && !OPTION_LIKE.test(next)) {
        value = next;
        index++;
      }
    }
    if (value === undefined || (value === "" && OPTIONS[name].empty !== true)) {
      fail({ key: "cli.error.missingValue", params: { option: raw } });
      continue;
    }
    given.set(name, { raw, value });
  }

  const langValue = given.get("lang")?.value;
  const lang = langValue !== undefined && isLocale(langValue) ? langValue : undefined;
  if (langValue !== undefined && lang === undefined) {
    fail({ key: "cli.error.lang", params: { value: langValue } });
  }
  const withLang = lang === undefined ? {} : { lang };

  const [first, ...rest] = positionals;
  if (first === "help") {
    const [target, extra] = rest;
    if (target !== undefined && !isCommand(target)) {
      return { kind: "error", error: unknownCommand(target), ...withLang };
    }
    if (extra !== undefined) fail({ key: "cli.error.tooManyArguments", params: { value: extra } });
    if (error !== undefined) return { kind: "error", error, ...withLang };
    return { kind: "help", ...(target === undefined ? {} : { command: target }), ...withLang };
  }
  if (first !== undefined && !isCommand(first)) {
    return { kind: "error", error: unknownCommand(first), ...withLang };
  }
  const command = first;
  const withCommand = command === undefined ? {} : { command };

  if (given.has("help")) return { kind: "help", ...withCommand, ...withLang };
  if (given.has("version")) return { kind: "version" };
  if (error !== undefined) return { kind: "error", error, ...withCommand, ...withLang };
  if (command === undefined) return { kind: "help", missingCommand: true, ...withLang };

  const allowed = new Set([...COMMAND_OPTIONS[command], ...GLOBAL_OPTIONS]);
  for (const [name, { raw }] of given) {
    if (!allowed.has(name)) {
      return {
        kind: "error",
        error: { key: "cli.error.unknownOption", params: { option: raw } },
        command,
        ...withLang,
      };
    }
  }
  // `diff <base> <head> [folder]` takes its two revisions before the folder.
  const [base, head] = command === "diff" ? rest : [];
  if (command === "diff" && (base === undefined || head === undefined)) {
    return {
      kind: "error",
      error: { key: "cli.error.diffRevisions", params: {} },
      command,
      ...withLang,
    };
  }
  // `import <file> [folder]` takes the spreadsheet before the folder.
  const [file] = command === "import" ? rest : [];
  if (command === "import" && file === undefined) {
    return {
      kind: "error",
      error: { key: "cli.error.importFile", params: {} },
      command,
      ...withLang,
    };
  }
  const exported =
    command === "export"
      ? parseExportArguments(rest[0], (name) => given.get(name)?.value)
      : undefined;
  if (exported !== undefined && "error" in exported)
    return { kind: "error", error: exported.error, command, ...withLang };
  const [dir, extra] =
    command === "diff"
      ? rest.slice(2)
      : command === "import" || command === "export"
        ? rest.slice(1)
        : rest;
  if (extra !== undefined) {
    return {
      kind: "error",
      error: { key: "cli.error.tooManyArguments", params: { value: extra } },
      command,
      ...withLang,
    };
  }

  const maxWarningsValue = given.get("maxWarnings")?.value;
  let maxWarnings: number | undefined;
  if (maxWarningsValue !== undefined) {
    maxWarnings = /^\d+$/.test(maxWarningsValue) ? Number(maxWarningsValue) : Number.NaN;
    if (!Number.isSafeInteger(maxWarnings)) {
      return {
        kind: "error",
        error: { key: "cli.error.maxWarnings", params: { value: maxWarningsValue } },
        command,
        ...withLang,
      };
    }
  }

  const contentValue = given.get("content")?.value;
  if (
    contentValue !== undefined &&
    !(IMPORT_SHEET_KINDS as readonly string[]).includes(contentValue)
  ) {
    return {
      kind: "error",
      error: {
        key: "cli.error.content",
        params: { value: contentValue, kinds: IMPORT_SHEET_KINDS.join(", ") },
      },
      command,
      ...withLang,
    };
  }
  const content = contentValue as ImportSheetKind | undefined;

  const today = given.get("today")?.value;
  if (today !== undefined && !isIsoDate(today)) {
    return {
      kind: "error",
      error: { key: "cli.error.today", params: { value: today } },
      command,
      ...withLang,
    };
  }

  const name = given.get("name")?.value;
  const out = given.get("out")?.value;
  const ref = given.get("ref")?.value;
  const stream = command === "assess" ? given.get("stream")?.value : undefined;
  return {
    kind: "run",
    command,
    ...(dir === undefined ? {} : { dir }),
    options: {
      ...(given.has("apply") ? { apply: true as const } : {}),
      ...(content === undefined ? {} : { content }),
      ...(given.has("example") ? { example: true as const } : {}),
      json: given.has("json"),
      ...withLang,
      ...(maxWarnings === undefined ? {} : { maxWarnings }),
      ...(name === undefined ? {} : { name }),
      ...(out === undefined ? {} : { out }),
      ...(ref === undefined ? {} : { ref }),
      ...(stream === undefined ? {} : { stream }),
      ...(today === undefined ? {} : { today }),
      ...(base === undefined || head === undefined ? {} : { revisions: [base, head] as const }),
      ...(file === undefined ? {} : { file }),
      ...(exported === undefined || "error" in exported ? {} : { exportView: exported.options }),
    },
  };
}

function unknownCommand(command: string): Message {
  return { key: "cli.error.unknownCommand", params: { command } };
}
