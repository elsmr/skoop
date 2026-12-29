import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { customType, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import * as v from "valibot";
import {
  type Download,
  DOWNLOAD_STATES,
  Device,
  type Enrichment,
  ENRICHMENT_STATES,
  type EnrichmentRun,
  type Event,
  type Follow,
  FOLLOW_STATES,
  type ImdbId,
  IndexerSpec,
  MediaItem,
  OFF_REASONS,
  Release,
  ROLES,
  RUN_KINDS,
  UserPrefs,
} from "@skoop/contract";

// Every entity the tool persists, once. `drizzle-kit generate` derives the
// migrations under ../drizzle from this file; `$inferSelect` derives the types
// the rest of the code uses. Change a column here and both follow.

// JSON columns go through their valibot schema on the way out, so a row edited
// by hand or by an older binary fails loudly instead of mistyping downstream.
const json = <S extends v.GenericSchema>(schema: S) =>
  customType<{ data: v.InferOutput<S>; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => JSON.stringify(value),
    fromDriver: (raw) => v.parse(schema, JSON.parse(raw)),
  });

// Moments are unix seconds in the file and Temporal.Instant in code; days
// (`since`, `releasableAt`) are "YYYY-MM-DD" text.
const instant = customType<{ data: Temporal.Instant; driverData: number }>({
  dataType: () => "integer",
  toDriver: (i) => Math.floor(i.epochMilliseconds / 1000),
  fromDriver: (s) => Temporal.Instant.fromEpochMilliseconds(s * 1000),
});
const now = sql`(unixepoch())`;
const stamps = {
  createdAt: instant("created_at").notNull().default(now),
  updatedAt: instant("updated_at").notNull().default(now),
};
// Tables whose rows are contract shapes read moments back as the ISO strings
// the wire carries; code that computes with one parses it there.
const isoInstant = customType<{ data: string; driverData: number }>({
  dataType: () => "integer",
  toDriver: (i) => Math.floor(Temporal.Instant.from(i).epochMilliseconds / 1000),
  fromDriver: (s) => Temporal.Instant.fromEpochMilliseconds(s * 1000).toString(),
});
const isoStamps = {
  createdAt: isoInstant("created_at").notNull().default(now),
  updatedAt: isoInstant("updated_at").notNull().default(now),
};

const imdbId = () => text("imdb_id").$type<ImdbId>();

// The metadata providers that answered for a row's data, and when: `found`
// is false when one answered that it does not know the title. A provider
// that failed is absent, so it is asked again. Null when the data came from
// anywhere else (a search hit, an older binary): who answered is unknown.
export const Answers = v.record(v.string(), v.object({ at: v.string(), found: v.boolean() }));
export type Answers = v.InferOutput<typeof Answers>;

export const items = sqliteTable("items", {
  imdbId: imdbId().primaryKey(),
  data: json(MediaItem)().notNull(),
  fetchedAt: instant("fetched_at").notNull().default(now),
  sources: json(Answers)(),
});

export const downloads = sqliteTable(
  "downloads",
  {
    id: integer().primaryKey(),
    imdbId: imdbId()
      .notNull()
      .references(() => items.imdbId),
    episodeKey: text("episode_key"),
    state: text({ enum: DOWNLOAD_STATES }).notNull(),
    release: json(Release)().notNull(),
    client: text().notNull(),
    clientId: text("client_id").notNull(),
    paths: json(v.array(v.string()))()
      .notNull()
      .default(sql`'[]'`),
    progressBytes: integer("progress_bytes").notNull().default(0),
    progressAt: isoInstant("progress_at"),
    downloadDir: text("download_dir"),
    ...isoStamps,
  },
  // A torrent in a client is one download while it is in flight; once that
  // one is done or failed, the same torrent may be downloaded again.
  (t) => [
    index("downloads_state").on(t.state),
    uniqueIndex("downloads_client")
      .on(t.client, t.clientId)
      .where(sql`${t.state} IN ('downloading', 'imported')`),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: integer().primaryKey(),
    ts: isoInstant("ts").notNull().default(now),
    downloadId: integer("download_id").references(() => downloads.id),
    type: text().notNull(),
    payload: json(v.record(v.string(), v.unknown()))()
      .notNull()
      .default(sql`'{}'`),
  },
  (t) => [index("events_download").on(t.downloadId)],
);

// One request to enrich files, as it was made. Rows point at the run that
// last asked for them; a run's progress is read off its rows, so it holds
// no state of its own.
export const enrichmentRuns = sqliteTable("enrichment_runs", {
  id: integer().primaryKey(),
  kind: text({ enum: RUN_KINDS }).notNull(),
  label: text().notNull(),
  downloadId: integer("download_id").references(() => downloads.id),
  createdAt: isoInstant("created_at").notNull().default(now),
});

// `durationMs` is how long the attempt that settled the row took; the
// median over an enricher's done rows is what an ETA is made of.
export const enrichments = sqliteTable(
  "enrichments",
  {
    id: integer().primaryKey(),
    downloadId: integer("download_id").references(() => downloads.id),
    runId: integer("run_id")
      .notNull()
      .references(() => enrichmentRuns.id),
    enricher: text().notNull(),
    path: text().notNull(),
    originalName: text("original_name").notNull(),
    releaseName: text("release_name").notNull(),
    imdbId: imdbId()
      .notNull()
      .references(() => items.imdbId),
    episodeKey: text("episode_key"),
    state: text({ enum: ENRICHMENT_STATES }).notNull().default("pending"),
    attempts: integer().notNull().default(0),
    nextAt: isoInstant("next_at").notNull().default(now),
    lastError: text("last_error"),
    durationMs: integer("duration_ms"),
    ...isoStamps,
  },
  (t) => [
    uniqueIndex("enrichments_target").on(t.enricher, t.path),
    index("enrichments_due").on(t.state, t.nextAt),
    index("enrichments_run").on(t.runId),
  ],
);

// A standing want: `download`'s planning loop, persisted and re-run by reconcile
// until the scope is on disk. `scope` is one of "*" (movie), "new", "all",
// "from:S03", "S03", "S03E05"; plan/scope.ts parses it.
export const follows = sqliteTable(
  "follows",
  {
    id: integer().primaryKey(),
    imdbId: imdbId()
      .notNull()
      .references(() => items.imdbId),
    scope: text().notNull(),
    since: text(),
    quality: text(),
    client: text(),
    state: text({ enum: FOLLOW_STATES }).notNull().default("active"),
    skip: json(v.array(v.number()))()
      .notNull()
      .default(sql`'[]'`),
    releasableAt: text("releasable_at"),
    nextAt: isoInstant("next_at").notNull().default(now),
    wantingSince: isoInstant("wanting_since"),
    lastCheckedAt: isoInstant("last_checked_at"),
    lastFoundAt: isoInstant("last_found_at"),
    lastError: text("last_error"),
    ...isoStamps,
  },
  (t) => [uniqueIndex("follows_scope").on(t.imdbId, t.scope), index("follows_due").on(t.state, t.nextAt)],
);

// ---- auth ------------------------------------------------------------------
// Indexers added from the web app, alongside those in config.toml.
export const indexers = sqliteTable("indexers", {
  name: text().primaryKey(),
  enabled: integer({ mode: "boolean" }).notNull().default(true),
  spec: json(IndexerSpec)().notNull(),
  ...stamps,
});

// Owner-editable knobs that are not per-browser and not worth a config key:
// `trackers` (string[]) so far. Each key's reader validates its own value.
export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: json(v.unknown())().notNull(),
  updatedAt: instant("updated_at").notNull().default(now),
});

// The daemon is its own OAuth authorization server. Users log in once at
// /oauth/authorize (a `sessions` row, cookie-bound) and clients hold JWT
// access tokens whose `jti` is an `oauth_tokens` row; the refresh token is the
// same row's `refresh_id`. Secrets are stored hashed; a leaked db yields nothing.

// Access and media tokens name their user by id alone and outlive the row, so
// an id is never given twice. SQLite's own would be: it hands out the highest
// plus one. Random ones start above any it ever gave, and stay whole numbers in JS.
export const users = sqliteTable("users", {
  id: integer()
    .primaryKey()
    .$defaultFn(() => randomInt(2 ** 32, 2 ** 48)),
  name: text().notNull().unique(),
  role: text({ enum: ROLES }).notNull(),
  passwordHash: text("password_hash"),
  prefs: json(UserPrefs)()
    .notNull()
    .default(sql`'{}'`),
  // Everything that keeps them turned off; `active` is whether nothing does. Nobody
  // gets in, or stays in, without it: see `getActiveUser` in db/auth.ts.
  offBy: json(v.array(v.picklist(OFF_REASONS)))("off_by")
    .notNull()
    .default(sql`'[]'`),
  active: integer({ mode: "boolean" })
    .notNull()
    .generatedAlwaysAs(sql`off_by = '[]'`, { mode: "virtual" }),
  ...stamps,
});

// Who a user is at an OpenID provider. `subject` alone says nothing: only
// together with the issuer that gave it does it name one person. One account
// there per person.
export const identities = sqliteTable(
  "identities",
  {
    issuer: text().notNull(),
    subject: text().notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // What they are called there, so that they can tell which account it is.
    name: text(),
    // Linked to a user who was here already, rather than having made them.
    linked: integer({ mode: "boolean" }).notNull().default(false),
    // The role their groups gave at the last sign-in; null when no group had a say in
    // it. For someone who has one, no claim about groups means they are in none.
    groupRole: text("group_role", { enum: ROLES }),
  },
  (t) => [primaryKey({ columns: [t.issuer, t.subject] }), uniqueIndex("identities_user").on(t.issuer, t.userId)],
);

// ---- SCIM --------------------------------------------------------------------
// The people and groups the provider at `issuer` has sent, as it sent them. A person
// is here only once it has, apart from who they are in `users`; taken back, the row
// goes and the user stays, turned off. `id` is what the provider knows them by: never
// given twice, nor to a person and a group both.

const millis = customType<{ data: Temporal.Instant; driverData: number }>({
  dataType: () => "integer",
  toDriver: (i) => i.epochMilliseconds,
  fromDriver: (ms) => Temporal.Instant.fromEpochMilliseconds(ms),
});
const scimResource = {
  id: text()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  issuer: text().notNull(),
  externalId: text("external_id"),
  created: millis().notNull(),
  // Moves only with a change the provider would see.
  modified: millis().notNull(),
};
export const scimUsers = sqliteTable(
  "scim_users",
  {
    ...scimResource,
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userName: text("user_name").notNull(),
    // As it is compared (auth.ts comparableName).
    userNameKey: text("user_name_key").notNull(),
  },
  (t) => [
    uniqueIndex("scim_users_user").on(t.issuer, t.userId),
    uniqueIndex("scim_users_name").on(t.issuer, t.userNameKey),
    uniqueIndex("scim_users_external").on(t.issuer, t.externalId),
  ],
);
export const scimGroups = sqliteTable(
  "scim_groups",
  { ...scimResource, displayName: text("display_name").notNull() },
  (t) => [uniqueIndex("scim_groups_external").on(t.issuer, t.externalId)],
);
export const scimMembers = sqliteTable(
  "scim_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => scimGroups.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => scimUsers.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.memberId] }), index("scim_members_member").on(t.memberId)],
);

// The provider sign-in a session came from, so that the provider can end it:
// its issuer, and its own id for the session (`sid`) if it sent one. Null for a
// password. Copied to the session's codes and along each token family, as those
// outlive the session's row.
const provider = { issuer: text(), sid: text() };

export const sessions = sqliteTable("sessions", {
  idHash: text("id_hash").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  ...provider,
  expiresAt: instant("expires_at").notNull(),
  createdAt: instant("created_at").notNull().default(now),
});

export const oauthCodes = sqliteTable("oauth_codes", {
  code: text().primaryKey(),
  clientId: text("client_id").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  scope: text().notNull(),
  redirectUri: text("redirect_uri"),
  codeChallenge: text("code_challenge"),
  codeChallengeMethod: text("code_challenge_method"),
  nonce: text(),
  authTime: integer("auth_time"),
  maxAge: integer("max_age"),
  // RFC 8707: the resources the grant is for, space-separated like `scope`.
  // Null for the first-party clients, whose tokens carry no audience.
  resource: text(),
  ...provider,
  expiresAt: instant("expires_at").notNull(),
  revokedAt: instant("revoked_at"),
});

// RFC 8628: a device that cannot show a login page asks for a pair of codes;
// the long one it polls the token endpoint with (stored hashed), the short
// one a signed-in person types on the web app, which sets `userId`. A row
// lives until the token is issued or `expiresAt` passes.
export const DEVICE_CODE_STATES = ["pending", "approved", "denied"] as const;
export const oauthDeviceCodes = sqliteTable("oauth_device_codes", {
  deviceCode: text("device_code").primaryKey(),
  userCode: text("user_code").notNull().unique(),
  clientId: text("client_id").notNull(),
  scope: text().notNull(),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  state: text({ enum: DEVICE_CODE_STATES }).notNull().default("pending"),
  expiresAt: instant("expires_at").notNull(),
  lastPollAt: instant("last_poll_at"),
  device: json(Device)(),
  createdAt: instant("created_at").notNull().default(now),
});

// RFC 7591: a client that registered itself at /oauth/register. Everything
// but `id` is its own unverified claim. A row nobody ever got a code for is
// pruned a day later, so `usedAt` is what keeps it.
export const oauthClients = sqliteTable("oauth_clients", {
  id: text().primaryKey(),
  name: text(),
  redirectUris: json(v.array(v.string()))("redirect_uris").notNull(),
  clientUri: text("client_uri"),
  logoUri: text("logo_uri"),
  createdAt: instant("created_at").notNull().default(now),
  usedAt: instant("used_at"),
});

// `codeId` is the token family: every token refreshed from one authorization
// shares it, so a replayed refresh token revokes the whole line.
export const oauthTokens = sqliteTable(
  "oauth_tokens",
  {
    id: text().primaryKey(),
    refreshId: text("refresh_id").unique(),
    clientId: text("client_id").notNull(),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    scope: text().notNull(),
    // The family's grant, copied from its authorization code: what refresh may give back.
    resource: text(),
    ...provider,
    codeId: text("code_id"),
    accessExpiresAt: instant("access_expires_at").notNull(),
    refreshExpiresAt: instant("refresh_expires_at"),
    revokedAt: instant("revoked_at"),
    // Set on every token of a TV's family, so the family can be listed and named.
    device: json(Device)(),
    // When the family's grant was made, copied along it: its first token is
    // pruned a day after the first refresh. Null on families from before 0014.
    grantedAt: instant("granted_at"),
    createdAt: instant("created_at").notNull().default(now),
  },
  (t) => [index("oauth_tokens_family").on(t.codeId)],
);

// Where each user stands in each file. `key` is "movie" or "S01E02". A
// row is either partway (`position` set, `watched` false) or done (`watched`
// true, `position` 0); db/watch.ts decides which from a playback report.
export const watch = sqliteTable(
  "watch",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    imdbId: imdbId().notNull(),
    key: text().notNull(),
    position: integer().notNull().default(0),
    duration: integer(),
    watched: integer({ mode: "boolean" }).notNull().default(false),
    updatedAt: instant("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.imdbId, t.key] })],
);

// A title the user took off Continue watching. It stays off until a watch
// row of that title is newer than `hiddenAt`; the row is never deleted.
export const watchHidden = sqliteTable(
  "watch_hidden",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    imdbId: imdbId().notNull(),
    hiddenAt: instant("hidden_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.imdbId] })],
);

export type User = typeof users.$inferSelect;
export type ScimUserRow = typeof scimUsers.$inferSelect;
export type ScimGroupRow = typeof scimGroups.$inferSelect;
export type WatchRow = typeof watch.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type OAuthCode = typeof oauthCodes.$inferSelect;
export type OAuthToken = typeof oauthTokens.$inferSelect;
export type OAuthDeviceCode = typeof oauthDeviceCodes.$inferSelect;
export type OAuthClientRow = typeof oauthClients.$inferSelect;

// Rows that leave the process are defined in @skoop/contract; each table must
// read back exactly that shape.
type Flat<T> = { [K in keyof T]: T[K] };
type Same<A, B> = (<T>() => T extends Flat<A> ? 1 : 2) extends <T>() => T extends Flat<B> ? 1 : 2 ? true : false;
const _conforms: Record<"downloads" | "events" | "enrichments" | "enrichmentRuns" | "follows", true> = {
  downloads: true satisfies Same<typeof downloads.$inferSelect, Download>,
  events: true satisfies Same<typeof events.$inferSelect, Event>,
  enrichments: true satisfies Same<typeof enrichments.$inferSelect, Enrichment>,
  enrichmentRuns: true satisfies Same<typeof enrichmentRuns.$inferSelect, EnrichmentRun>,
  follows: true satisfies Same<typeof follows.$inferSelect, Follow>,
};
export type IndexerRow = typeof indexers.$inferSelect;
