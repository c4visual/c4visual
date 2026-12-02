import { z } from "zod";

/** Audience modes: presentation presets, never permissions (ADR-0008). */
export const AUDIENCES = ["management", "keyuser", "expert"] as const;

export const Audience = z.enum(AUDIENCES);

export type Audience = z.infer<typeof Audience>;
