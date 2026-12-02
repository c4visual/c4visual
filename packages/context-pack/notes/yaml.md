# The YAML writer of the dbt export

`src/yaml.ts` writes the dbt export's `models/_c4visual.yml` (the sources, the
exposures, the semantic models and metrics). Read before changing how a value is quoted or
laid out. Decided in "Exports and AI" → "The YAML writer" (rule "YAML
writer", round 2, DWH/dbt lens) and ADR-0042 §11; the details below were following that plan, ADR-0014 and invariant 2.

## Why hand-written

dbt reads its YAML with PyYAML, a **YAML 1.1** reader, and then renders the values with **Jinja**.
Both misread workspace text written as it stands: `yes`, `on`, `off`, `null`, `~` become booleans
or nulls, `007` and `12:30` numbers (octal, base 60), and `{{`, `{%` or `{#` in a description is
rendered. A general YAML library chooses quoting by its own rules and knows nothing of Jinja, and
the package takes no external runtime dependency (`test/isomorphic.test.ts`).

## The values

| Value | Written | Use |
|---|---|---|
| a `string` | always double-quoted; `"`, `\` and every character YAML does not print escaped; `{{`, `{%`, `{#` as `{{ '{{' }}`, `{{ '{%' }}`, `{{ '{#' }}` | every text value from the workspace: names, descriptions, codes |
| `yamlPlain(token)` | plain, when the token is an identifier that is no YAML 1.1 boolean or null; otherwise like a string | the export's own vocabulary: `primary`, `sum`, `day`, `warn` |
| a `number` | plain decimals; an exponent form gets `.0` (`1.0e+21`, `1.0e-7`: YAML 1.1 reads `1e+21` as a string); NaN and infinities throw | `version: 2` |
| a `boolean` | `true`, `false` | `create_metric: false` |
| `yamlTemplate` | double-quoted with the YAML escapes, its own Jinja kept | MetricFlow `filter`s, `ref()` |
| `yamlMap(entries)` | the keys in the given order; an `undefined` value is left out; a key twice throws | every mapping (never a JS object: it moves `"1"` before `"b"`) |
| an array | a block sequence | every sequence |

- **Escapes:** `\0 \a \b \t \n \v \f \r \e` and `\N` (NEL), `\L` (LS), `\P` (PS), the rest of C0
  and C1 and DEL as `\xHH`, the byte order mark, U+FFFE and U+FFFF as `\uXXXX`. A lone surrogate is written as U+FFFD (dbt reads with libyaml's CSafeLoader when PyYAML has it, which refuses a surrogate escape; check by hand with both SafeLoader and CSafeLoader).
  All of them are YAML 1.1 escapes that PyYAML knows. Everything else stands as it is, umlauts
  included (the file is UTF-8). A value stays on one line, however long.
- **Jinja:** scanned from the left, so `{{{` escapes its first two braces and `{` stays. A lone
  `}}`, `%}` or `#}` is plain text outside a block and stays. Jinja's own newline handling still
  applies when dbt renders a value: it turns `\r\n` into `\n` and drops one final line break.
- **Keys:** plain when they are identifiers and no YAML 1.1 word, otherwise double-quoted and escaped like a string but without the Jinja escape (dbt renders values, never keys);
  longer than 1024 characters throws (the implicit-key limit).
- **Layout:** two-space indentation; a sequence below its key is indented two, an item's first
  line takes the dash (`- name: …`, `- - a`); an empty mapping or sequence is `{}` or `[]`; no
  `---`; one final newline. `yamlDocument(value, { comments })` writes the comments first as
  `# …` lines, a line break in one starting the next line and other control characters escaped.
  Comments are not Jinja-escaped: dbt reads the YAML before it renders, and comments are gone by
  then.

## Filter templates

`yamlTemplate` is a tagged template: its literal text is the export's own (written in the source
of the export, never from the workspace) and stays as written, `{{ Dimension('…') }}` included.
Every interpolation is one of two typed parts, anything else throws:

- `sqlLiteral(code, dialect?)`: a workspace code as the dialect's SQL string literal
  (`sqlStringLiteral` in `src/sql.ts`: `'` doubled in standard SQL and an unknown dialect, `\`
  doubled too in Snowflake, `\`, `'` and line breaks backslash-escaped in BigQuery and
  Databricks, `N'…'` on SQL Server for a code outside ASCII), the Jinja openers escaped.
  Jinja renders first (MetricFlow renders the filter), so `'a{{ '{{' }}b'` becomes `'a{{b'`.
- `templateName(name)`: a generated identifier (`[A-Za-z_][A-Za-z0-9_]*`, an entity path such as
  `rechnung__kunde__branche`); anything else throws, so a caller checks names first (SRC-018
  covers `dbt` names).

```ts
yamlTemplate`{{ Dimension('${templateName(path)}') }} = ${sqlLiteral(code)}`
```

An `IN` list of any length is several templates joined by `yamlTemplateConcat(parts)` (in
`yaml.ts`, not exported from the package): it takes `yamlTemplate` results only, so
the guarantee holds for the joined text too.

## Tests

`test/yaml.test.ts` reads every output back with `yaml` (ISC, a dev dependency) in its YAML 1.1
mode, failing on any error or warning, and renders the only Jinja the writer may leave: the hazard
table (YAML 1.1 booleans and nulls, numbers with leading zeros, base 60, umlauts, other scripts,
long text, a code with `'` and `}}`, a description with `{#`, quotes, backslashes, every kind of
control character and line break, YAML indicators) as values, as keys and as code literals; the
exact bytes of a dbt-shaped document; key order; plain tokens; comments; numbers and the errors.
