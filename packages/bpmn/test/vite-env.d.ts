// The subset of Vite's module features the tests use (Vitest runs on Vite). Declared here instead
// of referencing `vite/client`, which this package does not depend on.

interface ImportMeta {
  glob<T>(
    pattern: string | readonly string[],
    options: { eager: true; import?: string; query?: string },
  ): Record<string, T>;
}
