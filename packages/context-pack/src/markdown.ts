/**
 * The Markdown of one chunk, rendered from its data (`data.ts`) with the labels of
 * `packages/i18n` (`ui:contextPack`, `enums`) in the pack's locale. Display names and declared
 * texts appear as the files write them, keys in backticks so an AI can ask for them (MCP
 * `get_context_pack`, `explain_measure`, `get_fact`). Pure: the same data and locale give the
 * same text.
 */

import { getResources, type Locale } from "@c4visual/i18n";
import type {
  ChunkContent,
  FactData,
  FieldData,
  HeaderData,
  MasterDataData,
  MeasureData,
  WritingStepData,
} from "./data";
import { documentsLines } from "./documents";
import { physicalLines } from "./physical-markdown";
import {
  block,
  code,
  dimensionText,
  inline,
  interpolate,
  item,
  path,
  type Render,
  ref,
  refs,
  type Texts,
  textList,
  withoutTrailingNewlines,
} from "./render";

/** The title of a chunk as its heading shows it (the header's is a label). */
export function chunkTitle(chunk: ChunkContent, locale: Locale): string {
  const texts = getResources(locale, "ui").contextPack;
  if (chunk.kind !== "header") return chunk.title;
  const company = chunk.data.companyName;
  return company === undefined
    ? texts.titleWithoutCompany
    : interpolate(texts.title, { company: inline(company) });
}

/** The Markdown of `chunk`: a heading, then its lines; ends with a newline. */
export function chunkMarkdown(chunk: ChunkContent, locale: Locale): string {
  const render: Render = {
    texts: getResources(locale, "ui").contextPack,
    enums: getResources(locale, "enums"),
    names: chunk.kind === "header" ? {} : chunk.data.names,
  };
  const lines =
    chunk.kind === "header"
      ? headerLines(render, chunk.data, chunkTitle(chunk, locale))
      : [
          `## ${render.texts.chunk[chunk.kind]}: ${inline(chunk.title)}`,
          "",
          `\`${chunk.id}\``,
          "",
          ...(chunk.kind === "masterData"
            ? masterDataLines(render, chunk.data)
            : chunk.kind === "fact"
              ? factLines(render, chunk.data)
              : chunk.kind === "measure"
                ? measureLines(render, chunk.data)
                : chunk.kind === "physical"
                  ? physicalLines(render, chunk.data)
                  : documentsLines(render, chunk.data)),
        ];
  // One blank line between blocks, none at the end.
  const text = lines.filter((line, index) => line !== "" || lines[index - 1] !== "").join("\n");
  return `${withoutTrailingNewlines(text)}\n`;
}

// ---------------------------------------------------------------------------------------------
// Chunks

function headerLines(render: Render, data: HeaderData, title: string): string[] {
  const { texts } = render;
  const month = `m${String(data.fiscalYearStart).padStart(2, "0")}`;
  const monthName = Object.hasOwn(texts.month, month)
    ? texts.month[month as keyof Texts["month"]]
    : String(data.fiscalYearStart);
  return [
    `# ${title}`,
    "",
    texts.intro,
    "",
    ...(data.company === undefined
      ? []
      : [
          item(
            texts.label.company,
            `${inline(data.companyName ?? data.company)} (\`${data.company}\`)`,
          ),
        ]),
    item(texts.label.currency, data.currency),
    item(texts.label.fiscalYearStart, monthName),
    item(texts.label.locale, `\`${data.locale}\``),
    ...(data.commit === undefined ? [] : [item(texts.label.commit, `\`${data.commit}\``)]),
    item(texts.label.format, String(data.format)),
    "",
    ...(data.contents.length === 0
      ? []
      : [
          `**${texts.contents}**`,
          "",
          ...data.contents.map(
            (entry) => `- ${texts.chunk[entry.kind]}: ${inline(entry.title)} (\`${entry.id}\`)`,
          ),
        ]),
  ];
}

function masterDataLines(render: Render, data: MasterDataData): string[] {
  const { texts } = render;
  const implicit = data.groups.length === 1 && data.groups[0]?.implicit === true;
  const lines: string[] = [
    ...block(data.description),
    ...(data.businessKey === undefined
      ? []
      : [item(texts.label.businessKey, inline(data.businessKey))]),
    ...(data.owner === undefined ? [] : [item(texts.label.owner, ref(render, data.owner))]),
    ...textList(texts.label.aliases, data.aliases),
    ...textList(texts.label.caveats, data.caveats),
    ...(data.consumers === undefined
      ? []
      : [item(texts.label.consumers, refs(render, data.consumers))]),
    ...(data.measures === undefined
      ? []
      : [item(texts.label.measures, refs(render, data.measures))]),
  ];
  for (const group of data.groups) {
    const groupLines = [
      ...(group.leading.length === 0
        ? []
        : [item(texts.label.leading, refs(render, group.leading))]),
      ...(group.maintainedBy.length === 0
        ? []
        : [item(texts.label.maintainedBy, refs(render, group.maintainedBy))]),
      ...(group.consumers.length === 0
        ? []
        : [item(texts.label.consumers, refs(render, group.consumers))]),
    ];
    const fields = (data.fields ?? []).filter(
      (field) => (field.group ?? data.object) === group.group,
    );
    if (implicit) {
      lines.push(...groupLines, "", ...fieldLines(render, fields, `### ${texts.label.fields}`));
      continue;
    }
    lines.push(
      "",
      `### ${render.enums.elementKind.group}: ${ref(render, group.group)}`,
      "",
      ...block(group.description),
      ...groupLines,
      "",
      ...fieldLines(render, fields, `**${texts.label.fields}**`),
    );
  }
  // Object-level fields beside explicit groups (C4V-MD-006) keep their own list.
  const groupKeys = new Set(data.groups.map((group) => group.group));
  const loose = (data.fields ?? []).filter((field) => !groupKeys.has(field.group ?? data.object));
  if (loose.length > 0) lines.push("", ...fieldLines(render, loose, `### ${texts.label.fields}`));
  return lines;
}

function factLines(render: Render, data: FactData): string[] {
  const { texts, enums } = render;
  return [
    ...block(data.description),
    ...(data.grain === undefined ? [] : [item(texts.label.grain, inline(data.grain))]),
    item(texts.label.keyFields, refs(render, data.keyFields)),
    ...(data.degenerateDimensions === undefined
      ? []
      : [item(texts.label.degenerateDimensions, refs(render, data.degenerateDimensions))]),
    ...(data.header === undefined ? [] : [item(texts.label.header, ref(render, data.header))]),
    ...(data.lines === undefined ? [] : [item(texts.label.lines, refs(render, data.lines))]),
    ...(data.snapshot === undefined
      ? []
      : [item(texts.label.snapshot, enums.snapshotKind[data.snapshot])]),
    ...(data.origin === undefined ? [] : [item(texts.label.origin, ref(render, data.origin))]),
    ...textList(texts.label.aliases, data.aliases),
    ...textList(texts.label.caveats, data.caveats),
    ...(data.measures === undefined
      ? []
      : [item(texts.label.measures, refs(render, data.measures))]),
    "",
    ...fieldLines(render, data.fields, `### ${texts.label.fields}`),
    ...(data.dimensions === undefined
      ? []
      : [
          "",
          `### ${texts.label.dimensions}`,
          "",
          ...data.dimensions.map((dimension) => {
            const roles = dimension.roles
              .map((role) => interpolate(texts.dimension.via, { path: path(render, role) }))
              .join("; ");
            const conformed = dimension.conformed === true ? ` (${texts.dimension.conformed})` : "";
            return `- ${dimensionText(render, dimension.dimension)}${conformed}: ${roles}`;
          }),
        ]),
    ...(data.timeRoles === undefined
      ? []
      : [
          "",
          item(texts.label.timeRoles, data.timeRoles.map((role) => path(render, role)).join("; ")),
        ]),
    ...(data.relatedFacts === undefined
      ? []
      : [
          item(
            texts.label.relatedFacts,
            data.relatedFacts
              .map(
                (related) =>
                  `${ref(render, related.fact)} ${interpolate(texts.dimension.via, { path: path(render, related.path) })}`,
              )
              .join("; "),
          ),
        ]),
    ...(data.writtenBy === undefined
      ? []
      : ["", ...stepLines(render, data.writtenBy, `### ${texts.label.writtenBy}`)]),
  ];
}

function measureLines(render: Render, data: MeasureData): string[] {
  const { texts, enums } = render;
  const lines = [
    ...(data.description === undefined
      ? []
      : [item(texts.label.definition, inline(data.description))]),
    item(texts.label.department, ref(render, data.department)),
    ...(data.unit === undefined ? [] : [item(texts.label.unit, inline(data.unit))]),
    ...(data.unitPath === undefined ? [] : [item(texts.label.unit, path(render, data.unitPath))]),
    ...(data.direction === undefined
      ? []
      : [item(texts.label.direction, enums.measureDirection[data.direction])]),
    ...(data.target === undefined ? [] : [item(texts.label.target, inline(data.target))]),
    ...(data.additivity === undefined
      ? []
      : [item(texts.label.additivity, texts.additivity[data.additivity])]),
    ...textList(texts.label.aliases, data.aliases),
    ...textList(texts.label.caveats, data.caveats),
    ...textList(texts.label.questions, data.questions),
    ...(data.from === undefined ? [] : [item(texts.label.from, ref(render, data.from))]),
    ...(data.aggregation === undefined
      ? []
      : [item(texts.label.aggregation, enums.measureAggregation[data.aggregation])]),
    ...(data.overTime === undefined
      ? []
      : [item(texts.label.overTime, enums.overTimeAggregation[data.overTime])]),
    ...(data.fact === undefined ? [] : [item(texts.label.fact, ref(render, data.fact))]),
    ...(data.time === undefined ? [] : [item(texts.label.time, path(render, data.time))]),
    ...(data.by === undefined
      ? []
      : [
          item(
            texts.label.breakdowns,
            data.by
              .map((breakdown) =>
                breakdown.dimension === undefined
                  ? path(render, breakdown.path)
                  : `${path(render, breakdown.path)} (${dimensionText(render, breakdown.dimension)})`,
              )
              .join("; "),
          ),
        ]),
    ...(data.where === undefined
      ? []
      : [
          item(
            texts.label.filters,
            data.where
              .map(
                (filter) =>
                  `${path(render, filter.path)} ${enums.filterOperator[filter.operator]} ${filter.values.map((value) => code(value)).join(", ")}`,
              )
              .join("; "),
          ),
        ]),
    ...(data.formula === undefined ? [] : [item(texts.label.formula, code(data.formula))]),
    ...(data.operands === undefined
      ? []
      : [item(texts.label.operands, refs(render, data.operands))]),
    ...(data.facts === undefined ? [] : [item(texts.label.facts, refs(render, data.facts))]),
    ...(data.reports === undefined ? [] : [item(texts.label.reports, refs(render, data.reports))]),
  ];
  const origin = data.origin;
  if (origin === undefined) return lines;
  const originLines = [
    ...(origin.field === undefined
      ? []
      : [item(render.enums.elementKind.field, ref(render, origin.field))]),
    ...(origin.data === undefined ? [] : [item(texts.label.data, ref(render, origin.data))]),
    ...(origin.group === undefined
      ? []
      : [item(render.enums.elementKind.group, ref(render, origin.group))]),
    ...(origin.leading === undefined
      ? []
      : [item(texts.label.leading, refs(render, origin.leading))]),
    ...(origin.origin === undefined ? [] : [item(texts.label.origin, ref(render, origin.origin))]),
  ];
  return [
    ...lines,
    "",
    `### ${texts.label.source}`,
    "",
    ...originLines,
    ...(origin.writtenBy === undefined
      ? []
      : ["", ...stepLines(render, origin.writtenBy, `**${texts.label.writtenBy}**`)]),
  ];
}

// ---------------------------------------------------------------------------------------------
// Pieces

function fieldLines(render: Render, fields: readonly FieldData[], heading: string): string[] {
  if (fields.length === 0) return [];
  const { texts, enums } = render;
  const lines = [heading, ""];
  for (const field of fields) {
    const facts = [
      ...(field.type === undefined ? [] : [enums.fieldType[field.type]]),
      ...(field.keyField === true ? [texts.field.keyField] : []),
      ...(field.unit === undefined
        ? []
        : [interpolate(texts.field.unit, { unit: inline(field.unit) })]),
      ...(field.unitField === undefined
        ? []
        : [interpolate(texts.field.unitField, { field: ref(render, field.unitField) })]),
      ...(field.references === undefined
        ? []
        : [interpolate(texts.field.references, { target: ref(render, field.references) })]),
    ];
    lines.push(`- ${ref(render, field.field)}${facts.map((fact) => ` · ${fact}`).join("")}`);
    // Inside a list item: the description's lines indented, its blank lines left out.
    lines.push(
      ...block(field.description)
        .filter((line) => line !== "")
        .map((line) => `  ${line}`),
    );
    if (field.values !== undefined) {
      const values = field.values.map((value) =>
        value.label === undefined ? code(value.code) : `${code(value.code)} ${inline(value.label)}`,
      );
      lines.push(`  - ${texts.label.values}: ${values.join(", ")}`);
    }
    if (field.aliases !== undefined) {
      lines.push(`  - ${texts.label.aliases}: ${field.aliases.map(inline).join(", ")}`);
    }
    for (const caveat of field.caveats ?? [])
      lines.push(`  - ${texts.label.caveats}: ${inline(caveat)}`);
  }
  return lines;
}

function stepLines(render: Render, steps: readonly WritingStepData[], heading: string): string[] {
  const { texts } = render;
  return [
    heading,
    "",
    ...steps.map((step) => {
      const name =
        step.name === undefined ? code(step.step) : `${inline(step.name)} (${code(step.step)})`;
      const text = interpolate(texts.step.inProcess, {
        step: name,
        process: ref(render, step.process),
      });
      const system =
        step.system === undefined
          ? ""
          : ` ${interpolate(texts.step.withSystem, { system: ref(render, step.system) })}`;
      return `- ${text}${system}: ${ref(render, step.data)}`;
    }),
  ];
}
