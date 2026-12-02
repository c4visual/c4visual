# Error log privacy

`logging.ts` supplies the root `logger.serializers.err`; request children and app-owned jobs inherit
it. Public `DrizzleQueryError` / `pg.DatabaseError` anywhere in causes, aggregate members or
inspectable enumerable metadata replace the **whole** error with fixed type/message/stack and an
optional five-character SQLSTATE in a known PostgreSQL class. Query, parameters, original stack,
row/detail/hint, cause and raw error are never copied. Pino 10.4.0 is declared directly for its
public `stdSerializers.err`; do not import Fastify internals or undeclared transitive packages.

Inspection is bounded (64 objects, depth 16, 256 enumerable properties, eight prototype links).
Cycles/repeated object references, exceeded bounds, dynamic causes/toJSON and accessor properties
fail closed to a fixed generic error when database identity cannot safely be established. Pino's
non-enumerable standard fields are checked too; only Node's captured intrinsic lazy stack getter
is allowed, so custom stack/message/name/constructor getters are never invoked. Ordinary
inspectable errors retain Pino's default message, cause stack and custom diagnostic fields. This
boundary does not redact arbitrary separately logged fields: callers still must never log SQL,
credentials, transcript/provider blocks or database error messages outside `err`. Existing HTTP
Authorization/Cookie/Set-Cookie redaction and OIDC callback query masking remain in place.

`main.ts` was checked: direct stderr before the app exists covers config, repository opening and
supported-git checks, before any database query. It is **not** passed through this serializer.
Database migration/retry, connection errors and shutdown use the configured app logger. Do not
claim protection for arbitrary console output or errors logged outside that root logger.

A database error's `code` is its SQLSTATE or, without one, the first of Node's connection codes
in its graph (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EHOSTUNREACH`,
`ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN`; an exact list, read as a data property only), so an
unreachable host and a refused password differ in the log. Without either, the fixed token
`ETIMEDOUT` when the graph holds one of node-postgres's connect-timeout messages
(`CONNECT_TIMEOUT_MESSAGES` in `db/errors.ts`, matched exactly; the message itself never
passes): the pool's 5 s connect timeout comes before the operating system's `ETIMEDOUT`, so a
host that drops packets (a firewall, a paused VM) fails without any code. `waitForDatabase`
retries those messages as it retries the transient codes (`isTransientDatabaseError`; each
attempt then takes the connect timeout, about a minute and a half altogether). `main.ts` adds
`databaseStartupHint(error, databaseUrl)` to its `startup failed` line: a fixed English sentence
per code (28P01 refused password, 28000 refused login, 3D000 missing database, unreachable,
unresolved, 57P03 starting) or for the code-less connect timeout ("did not answer within 5 s"),
with the user, host:port and database name of `DATABASE_URL`, never its password and never the
server's message.
