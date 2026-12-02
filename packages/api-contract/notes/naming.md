# Naming

- Contract-owned shapes: a PascalCase schema and a type of the same name (`Session`, `RefInfo`).
  `z.infer` is the parsed (output) type; clients send `z.input` (see `RouteInput`).
- Schemas for model-owned types end in `Schema` and export no type, so they don't clash with the
  model's names.
- Value sets: `UPPER_CASE` tuple + `z.enum` (`REF_KINDS`/`RefKind`, `AUDIENCES`/`Audience`).
- Roles are `UserRole` (`model` already has `Role`, the DSL role element).
