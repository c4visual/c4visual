import { defineConfig } from "drizzle-kit";

// `drizzle-kit generate` (pnpm db:generate) needs no database connection. The server applies the
// migrations itself at startup (src/db/migrate.ts).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
