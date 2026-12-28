/** Fastify API server: auth, git-backed workspace, compile cache, REST API, MCP. */
export { type AppDependencies, buildApp } from "./app.ts";
export type { AuthContext } from "./auth/grants.ts";
export { isDepartmentId, normalizeWorkspacePath } from "./auth/permissions.ts";
export { hasRole, ROLES, type Role, type RouteRole } from "./auth/roles.ts";
export {
  type Config,
  ConfigError,
  KNOWLEDGE_CONTAINER_OFF,
  type KnowledgeContainerConfig,
  type LocalAdminConfig,
  loadConfig,
  MAIL_OFF,
  type MailConfig,
  MIRROR_OFF,
  type MirrorConfig,
  OIDC_PROVIDERS,
  type OidcConfig,
  type OidcProvider,
} from "./config.ts";
export { connectDatabase, type Database, type DatabaseConnection } from "./db/client.ts";
export { MIGRATIONS_FOLDER, migrateDatabase } from "./db/migrate.ts";
export {
  isMirroredRef,
  MIRROR_VARIABLES,
  type MirrorPush,
  MirrorService,
  type MirrorState,
  type MirrorStatus,
} from "./mirror/mirror-service.ts";
export { addRoute, ROUTES, type RouteDescriptor } from "./routes/descriptors.ts";
