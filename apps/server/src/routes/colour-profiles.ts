import {
  ROUTES as API,
  type ColourProfile,
  type ColourProfileAction,
  type ColourProfilesResponse,
  coloursByName,
  flatColours,
  ProfileColours,
  type SaveColourProfileRequest,
  STANDARD_COLOUR_PROFILE,
} from "@c4visual/api-contract";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, transportOf } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { findErrorCode } from "../db/errors.ts";
import { colourProfiles } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { changedMeanwhile, valuesToStore } from "../write/seen.ts";
import { addContractRoute, BODY_OVERHEAD, type ContractHandler } from "./descriptors.ts";

/** The built-in profile's name in the audit log; the app shows its own text („Standard“). */
const STANDARD_NAME = "Standard";

/** A change comes with what was seen: twice as much as a profile that fits a request without it. */
const UPDATE_BODY_LIMIT = 2 * BODY_OVERHEAD;

/**
 * Name and colours to store of what somebody says against what they saw, each colour for itself.
 *
 * @throws ApiProblem `changed_meanwhile`, also when the colours of both are more than a profile may have
 */
function profileToStore(
  now: SaveColourProfileRequest,
  seen: SaveColourProfileRequest | undefined,
  said: SaveColourProfileRequest,
): SaveColourProfileRequest {
  if (seen === undefined) return said;
  const { name } = valuesToStore({ name: now.name }, { name: seen.name }, { name: said.name });
  const colours = ProfileColours.safeParse(
    coloursByName(
      valuesToStore(flatColours(now.colours), flatColours(seen.colours), flatColours(said.colours)),
    ),
  );
  if (!colours.success) throw changedMeanwhile();
  return { name, colours: colours.data };
}

/** PostgreSQL's `unique_violation`. */
const UNIQUE_VIOLATION: ReadonlySet<string> = new Set(["23505"]);

const profileColumns = {
  id: colourProfiles.id,
  name: colourProfiles.name,
  colours: colourProfiles.colours,
  isDefault: colourProfiles.isDefault,
  updatedAt: colourProfiles.updatedAt,
};

type ProfileRow = {
  readonly id: string;
  readonly name: string;
  readonly colours: ProfileColours;
  readonly isDefault: boolean;
  readonly updatedAt: Date;
};

function profileOut(row: ProfileRow): ColourProfile {
  return {
    id: row.id,
    name: row.name,
    colours: row.colours,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** „Standard“ is no row: it can be neither renamed, changed nor deleted. */
function refuseStandard(id: string): void {
  if (id === STANDARD_COLOUR_PROFILE) {
    throw new ApiProblem("conflict", "The built-in profile Standard cannot be changed");
  }
}

/** A name is the built-in profile's, in any case: no saved profile may take it. */
function refuseStandardName(name: string): void {
  if (name.toLowerCase() === STANDARD_NAME.toLowerCase()) {
    throw new ApiProblem("conflict", "A colour profile with this name exists already");
  }
}

/**
 * The colour profiles of „Einfärben nach“ (ADR-0039): app settings in PostgreSQL, presentation
 * only, never architecture facts (invariant 1) or a permission. Every reading role lists them
 * (also the public demo's visitor: a `GET` with the scope `read`); admins save, rename, delete and
 * pick the company default from a session. Every write records one `colour-profile` audit event
 * with the action, the profile's id and its name, never its colours. The built-in „Standard“ has
 * no row and is refused by every write but "default".
 */
export function registerColourProfileRoutes(
  app: FastifyInstance,
  deps: { readonly db: Database; readonly recordAudit: RecordAudit },
): void {
  const { db, recordAudit } = deps;

  async function audit(
    request: FastifyRequest,
    action: ColourProfileAction,
    profile: { readonly id: string; readonly name: string },
  ): Promise<void> {
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type: "colour-profile",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        action,
        profileId: profile.id,
        name: profile.name,
      },
      request.log,
      { profileId: profile.id },
    );
  }

  async function list(): Promise<ColourProfilesResponse> {
    const rows = await db
      .select(profileColumns)
      .from(colourProfiles)
      .orderBy(asc(sql`lower(${colourProfiles.name})`), asc(colourProfiles.id));
    return {
      defaultProfile: rows.find((row) => row.isDefault)?.id ?? STANDARD_COLOUR_PROFILE,
      profiles: rows.map(profileOut),
    };
  }

  addContractRoute(app, API.listColourProfiles, () => list());

  addContractRoute(app, API.createColourProfile, async ({ body }, request) => {
    refuseStandardName(body.name);
    const [row] = await db
      .insert(colourProfiles)
      .values({ name: body.name, colours: body.colours })
      .onConflictDoNothing()
      .returning(profileColumns);
    if (row === undefined) {
      throw new ApiProblem("conflict", "A colour profile with this name exists already");
    }
    request.log.info({ profileId: row.id }, "colour profile created");
    await audit(request, "create", row);
    return profileOut(row);
  });

  const update: ContractHandler<typeof API.updateColourProfile> = async (
    { params, body: { seen, ...said } },
    request,
  ) => {
    refuseStandard(params.id);
    refuseStandardName(said.name);
    let row: ProfileRow | undefined;
    try {
      row = await db.transaction(async (tx) => {
        // Before the row: a switch of the default takes the table and then rows, and the two would wait for each other.
        await tx.execute(sql`lock table ${colourProfiles} in row exclusive mode`);
        const [now] = await tx
          .select(profileColumns)
          .from(colourProfiles)
          .where(eq(colourProfiles.id, params.id))
          .for("update");
        if (now === undefined) throw new ApiProblem("not_found", "No such colour profile");
        const { name, colours } = profileToStore(now, seen, said);
        const taken = await tx
          .select({ id: colourProfiles.id })
          .from(colourProfiles)
          .where(
            sql`lower(${colourProfiles.name}) = lower(${name}) and ${colourProfiles.id} <> ${params.id}`,
          );
        if (taken.length > 0) {
          throw new ApiProblem("conflict", "A colour profile with this name exists already");
        }
        const [written] = await tx
          .update(colourProfiles)
          .set({ name, colours, updatedAt: sql`now()` })
          .where(eq(colourProfiles.id, params.id))
          .returning(profileColumns);
        return written;
      });
    } catch (error) {
      // Another admin took the name between the check and the write: the unique index refuses it.
      if (findErrorCode(error, UNIQUE_VIOLATION) !== undefined) {
        throw new ApiProblem("conflict", "A colour profile with this name exists already");
      }
      throw error;
    }
    if (row === undefined) throw new ApiProblem("not_found", "No such colour profile");
    request.log.info({ profileId: row.id }, "colour profile updated");
    await audit(request, "update", row);
    return profileOut(row);
  };
  addContractRoute(app, API.updateColourProfile, update, { bodyLimit: UPDATE_BODY_LIMIT });

  addContractRoute(app, API.deleteColourProfile, async ({ params }, request) => {
    refuseStandard(params.id);
    const [row] = await db
      .delete(colourProfiles)
      .where(eq(colourProfiles.id, params.id))
      .returning(profileColumns);
    if (row === undefined) throw new ApiProblem("not_found", "No such colour profile");
    request.log.info({ profileId: row.id }, "colour profile deleted");
    await audit(request, "delete", row);
    return undefined;
  });

  addContractRoute(app, API.setDefaultColourProfile, async ({ body }, request) => {
    const profile = body.profile;
    const chosen = await db.transaction(async (tx) => {
      // One switch at a time: a concurrent one's clear could not see the default this one sets,
      // and its own set would then break the partial unique index (one default at a time).
      await tx.execute(sql`lock table ${colourProfiles} in share row exclusive mode`);
      // Clear first: the partial unique index allows one default at a time.
      await tx
        .update(colourProfiles)
        .set({ isDefault: false })
        .where(eq(colourProfiles.isDefault, true));
      if (profile === STANDARD_COLOUR_PROFILE) {
        return { id: STANDARD_COLOUR_PROFILE, name: STANDARD_NAME };
      }
      const [row] = await tx
        .update(colourProfiles)
        .set({ isDefault: true })
        .where(eq(colourProfiles.id, profile))
        .returning({ id: colourProfiles.id, name: colourProfiles.name });
      if (row === undefined) throw new ApiProblem("not_found", "No such colour profile");
      return row;
    });
    request.log.info({ profileId: chosen.id }, "colour profile default set");
    await audit(request, "default", chosen);
    return list();
  });
}
