import {
  COMMAND_OPTIONS,
  COMMANDS,
  type CommandName,
  OPTIONS,
  type OptionName,
  type OptionSpec,
} from "./args";
import type { CliMessageKey, Messages } from "./messages";
import { VERSION } from "./version";

const OPTION_TEXT: Readonly<Record<OptionName, CliMessageKey>> = {
  audience: "cli.help.option.audience",
  collapsed: "cli.help.option.collapsed",
  colorBy: "cli.help.option.colorBy",
  focus: "cli.help.option.focus",
  format: "cli.help.option.format",
  grouping: "cli.help.option.grouping",
  level: "cli.help.option.level",
  measure: "cli.help.option.measure",
  metricPrefix: "cli.help.option.metricPrefix",
  parts: "cli.help.option.parts",
  prefix: "cli.help.option.prefix",
  property: "cli.help.option.property",
  report: "cli.help.option.report",
  stream: "cli.help.option.stream",
  area: "cli.help.option.area",
  system: "cli.help.option.system",
  theme: "cli.help.option.theme",

  apply: "cli.help.option.apply",
  content: "cli.help.option.content",
  example: "cli.help.option.example",
  help: "cli.help.option.help",
  json: "cli.help.option.json",
  lang: "cli.help.option.lang",
  maxWarnings: "cli.help.option.maxWarnings",
  name: "cli.help.option.name",
  out: "cli.help.option.out",
  ref: "cli.help.option.ref",
  today: "cli.help.option.today",
  version: "cli.help.option.version",
};

/** The help of `c4visual` (no command) or of one command, in the messages' language. */
export function helpLines(messages: Messages, command?: CommandName): string[] {
  const t = messages.text;
  const folder = `[${t("cli.help.placeholder.folder")}]`;
  const options = `[${t("cli.help.placeholder.options")}]`;
  /**
   * The positional arguments of a command: `diff` takes two revisions before the folder,
   * `import` the spreadsheet.
   */
  const operands = (name: CommandName) =>
    name === "diff"
      ? `<${t("cli.help.placeholder.base")}> <${t("cli.help.placeholder.head")}> ${folder}`
      : name === "export"
        ? `<${t("cli.help.placeholder.view")}> ${folder}`
        : name === "import"
          ? `<${t("cli.help.placeholder.file")}> ${folder}`
          : folder;

  if (command === undefined) {
    return [
      `c4visual ${VERSION}`,
      t("cli.help.summary"),
      "",
      `${t("cli.help.usage")}: c4visual <${t("cli.help.placeholder.command")}> ${folder} ${options}`,
      "",
      `${t("cli.help.commands")}:`,
      ...table(
        COMMANDS.map(
          (name) => [`${name} ${operands(name)}`, t(`cli.help.description.${name}`)] as const,
        ),
      ),
      "",
      `${t("cli.help.options")}:`,
      ...table(
        (["lang", "help", "version"] as const).map(
          (name) => [optionLabel(OPTIONS[name], messages), t(OPTION_TEXT[name])] as const,
        ),
      ),
      "",
      t("cli.help.commandHelp"),
      t("cli.help.exitCodes"),
    ];
  }

  const names: readonly OptionName[] = [...COMMAND_OPTIONS[command], "help"];
  const optionText = (name: OptionName) =>
    t(
      command === "export" && name === "out"
        ? "cli.help.option.outExport"
        : command === "export" && name === "today"
          ? "cli.help.option.todayExport"
          : command === "init" && name === "lang"
            ? "cli.help.option.langInit"
            : command === "assess" && name === "stream"
              ? "cli.help.option.streamAssess"
              : command === "mcp" && name === "ref"
                ? "cli.help.option.refMcp"
                : OPTION_TEXT[name],
    );
  const lines = [
    `${t("cli.help.usage")}: c4visual ${command} ${operands(command)} ${options}`,
    "",
    t(`cli.help.description.${command}`),
    ...(command === "mcp" ? [t("cli.help.mcpAccess")] : []),
    ...(command === "export" ? [t("cli.help.exportViews")] : []),
    ...(command === "diff" ? [t("cli.help.diffRepository")] : []),
    ...(command === "import" ? [t("cli.help.importFolder")] : []),
    "",
    `${t("cli.help.options")}:`,
    ...table(
      names.map((name) => [optionLabel(OPTIONS[name], messages), optionText(name)] as const),
    ),
  ];
  // diff, init and mcp exit with 0 or 2 only; the exit codes are about findings. import has its own.
  if (command === "validate" || command === "build") lines.push("", t("cli.help.exitCodes"));
  if (command === "import") lines.push("", t("cli.help.importExitCodes"));
  return lines;
}

/** `-o, --out <file>`, `--lang de|en`, `--json`. */
function optionLabel(spec: OptionSpec, messages: Messages): string {
  const value =
    spec.value === undefined
      ? ""
      : spec.value === "lang"
        ? " de|en"
        : spec.value === "n"
          ? " <n>"
          : ` <${messages.text(`cli.help.placeholder.${spec.value}`)}>`;
  return `${spec.short === undefined ? "" : `${spec.short}, `}${spec.flag}${value}`;
}

/** Two aligned columns, indented by two spaces. */
function table(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}
