import {
	checkValue,
	EpochMs,
	equal,
	GroupId,
	KeptFrom,
	KindName,
	PersonId,
	type Schema as PiSchema,
	SessionId,
	type Static,
	ThingId,
	ThingOrWorkspaceId,
	unsafe,
	ViewId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import {
	isPlainRecord,
	normalizeChordJsonSchema,
	ORIGIN_PI_SCHEMAS,
	prepareAstForPiJsonSchema,
} from "./schema-normalize.ts";

export interface FromPiSchemaOptions {
	readonly identifier?: string | undefined;
}

/**
 * Compiles an `effect/Schema` directly into a Chord/Pi Roam `PiSchema<S["Encoded"]>`
 * via `Schema.toJsonSchemaDocument`, normalizing to Chord's snapshot vocabulary,
 * preserving `Schema.optional` exact semantics (omitted key, never `null`), and
 * round-tripping `fromPiSchema(...)` definitions losslessly.
 */
export function toPiSchema<S extends Schema.Top>(schema: S): PiSchema<S["Encoded"]> {
	// TODO
}

/**
 * Wraps a `@earendil-works/pi-schema` definition as an `effect/Schema` codec
 * with `DecodingServices = never` and `EncodingServices = never` (satisfying
 * `Query.Service.NoServices`). Records original `piSchema` metadata so
 * `toPiSchema(fromPiSchema(piSchema))` round-trips losslessly.
 */
export function fromPiSchema<S extends PiSchema>(
	piSchema: S,
	options?: FromPiSchemaOptions,
): Schema.declare<Static<S>> {
	// TODO
}

/** Canonical lossless Effect Schema codecs for Pi Roam's branded wire IDs (`DecodingServices = never`). */
export const PiWorkspaceIdSchema = fromPiSchema(WorkspaceId, { identifier: "WorkspaceId" });
export const PiThingIdSchema = fromPiSchema(ThingId, { identifier: "ThingId" });
export const PiThingOrWorkspaceIdSchema = fromPiSchema(ThingOrWorkspaceId, { identifier: "ThingOrWorkspaceId" });
export const PiPersonIdSchema = fromPiSchema(PersonId, { identifier: "PersonId" });
export const PiGroupIdSchema = fromPiSchema(GroupId, { identifier: "GroupId" });
export const PiSessionIdSchema = fromPiSchema(SessionId, { identifier: "SessionId" });
export const PiKindNameSchema = fromPiSchema(KindName, { identifier: "KindName" });
export const PiViewIdSchema = fromPiSchema(ViewId, { identifier: "ViewId" });
export const PiEpochMsSchema = fromPiSchema(EpochMs, { identifier: "EpochMs" });
export const PiKeptFromSchema = fromPiSchema(KeptFrom, { identifier: "KeptFrom" });

export type PiSchemaStructFields<T extends Record<string, PiSchema>> = {
	readonly [K in keyof T]: Schema.declare<Static<T[K]>>;
};

/**
 * Maps a record of `@earendil-works/pi-schema` definitions into a
 * `Schema.Struct` with `R = never` on every field.
 */
export function piSchemaStruct<const T extends Record<string, PiSchema>>(
	fields: T,
): Schema.Struct<PiSchemaStructFields<T>> {
	// TODO
}

export type CanMap<TTick extends string = string> = Readonly<Record<TTick, boolean>>;

export interface ChordReadSnapshot<TData, TTick extends string = string> {
	readonly data: TData;
	readonly can: CanMap<TTick>;
}

type CanSchemaOf<TTicks extends ReadonlyArray<string> | undefined> = TTicks extends readonly [string, ...Array<string>]
	? Schema.Struct<{ readonly [K in TTicks[number]]: Schema.Boolean }>
	: Schema.$Record<Schema.String, Schema.Boolean>;

/**
 * Builds the pure serializable `{ readonly data, readonly can }` snapshot
 * schema emitted by `defineChordHoldQuery` and hydrated `thingPage` handoffs.
 */
export function contractReadSnapshotSchema<
	DataSchema extends Schema.Top & {
		readonly DecodingServices: never;
		readonly EncodingServices: never;
	},
	const TTicks extends ReadonlyArray<string> | undefined = undefined,
>(
	dataSchema: DataSchema,
	tickNames?: TTicks,
): Schema.Struct<{
	readonly data: DataSchema;
	readonly can: CanSchemaOf<TTicks>;
}>;
export function contractReadSnapshotSchema<
	const ReadSchemas extends Record<string, PiSchema>,
	const TTicks extends ReadonlyArray<string> | undefined = undefined,
>(
	readSchemas: ReadSchemas,
	tickNames?: TTicks,
): Schema.Struct<{
	readonly data: Schema.Struct<PiSchemaStructFields<ReadSchemas>>;
	readonly can: CanSchemaOf<TTicks>;
}>;
export function contractReadSnapshotSchema(
	readSchemasOrData: Schema.Top | Record<string, PiSchema>,
	tickNames?: ReadonlyArray<string>,
): Schema.Struct<{
	// biome-ignore lint/suspicious/noExplicitAny: widens both overload return types without leaking `any` to callers
	readonly data: any;
	// biome-ignore lint/suspicious/noExplicitAny: widens closed tick Struct and Record return types for overload impl
	readonly can: any;
}> {
	// TODO
}
