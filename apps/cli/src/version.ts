import packageJson from "../../../package.json" with { type: "json" };

/** The CLI release (the root `package.json`), shown by `--version` and sent as MCP `serverInfo`. */
export const VERSION: string = packageJson.version;
