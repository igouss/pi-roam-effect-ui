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

function defaultIdentifier(piSchema: PiSchema): string {
	if (typeof piSchema === "object" && piSchema !== null) {
		const meta = piSchema as { readonly title?: unknown; readonly $id?: unknown };
		if (typeof meta.title === "string" && meta.title.length > 0) return meta.title;
		if (typeof meta.$id === "string" && meta.$id.length > 0) return meta.$id;
	}
	return "PiSchema";
}

/**
 * Compiles an `effect/Schema` directly into a Chord/Pi Roam `PiSchema<S["Encoded"]>`
 * via `Schema.toJsonSchemaDocument`, normalizing to Chord's snapshot vocabulary,
 * preserving `Schema.optional` exact semantics (omitted key, never `null`), and
 * round-tripping `fromPiSchema(...)` definitions losslessly.
 */
export function toPiSchema<S extends Schema.Top>(schema: S): PiSchema<S["Encoded"]> {
	if (!Schema.isSchema(schema)) {
		throw new TypeError(
			"toPiSchema: expected an effect/Schema instance. If you already have a Pi Roam JSON Schema, pass it directly or wrap it with fromPiSchema(...).",
		);
	}
	const { ast: preparedAst, placeholders } = prepareAstForPiJsonSchema(schema.ast);
	const doc = Schema.toJsonSchemaDocument(Schema.make(preparedAst));
	const extraDefs: Record<string, unknown> = {};
	const root = normalizeChordJsonSchema(doc.schema, placeholders, extraDefs);
	const defsEntries = Object.entries(doc.definitions);
	const mergedDefs: Record<string, unknown> = {};
	if (isPlainRecord(root) && isPlainRecord(root.$defs)) {
		for (const [k, v] of Object.entries(root.$defs)) {
			if (!placeholders.has(k)) mergedDefs[k] = v;
		}
	}
	for (const [defName, defSchema] of defsEntries) {
		if (placeholders.has(defName)) continue;
		mergedDefs[defName] = normalizeChordJsonSchema(defSchema, placeholders, extraDefs);
	}
	for (const [k, v] of Object.entries(extraDefs)) {
		mergedDefs[k] = v;
	}
	if (isPlainRecord(root) && Object.keys(mergedDefs).length > 0) {
		return unsafe<S["Encoded"]>({ ...root, $defs: mergedDefs });
	}
	return unsafe<S["Encoded"]>(root as PiSchema);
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
	if (Schema.isSchema(piSchema) || (typeof piSchema !== "boolean" && !isPlainRecord(piSchema))) {
		throw new TypeError(
			"fromPiSchema: expected a Pi Roam JSON Schema definition (not an effect/Schema instance; use toPiSchema(...) to compile an effect/Schema).",
		);
	}
	const label = options?.identifier ?? defaultIdentifier(piSchema);
	const declared = Schema.declare<Static<S>>((u): u is Static<S> => checkValue(piSchema, u) === undefined, {
		identifier: label,
		expected: label,
		toEquivalence: () => (a, b) => equal(a, b),
		toCodecJson: () => undefined,
	});
	ORIGIN_PI_SCHEMAS.set(declared.ast, piSchema);
	return declared;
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
	const mapped: Record<string, Schema.declare<unknown>> = {};
	for (const key of Object.keys(fields)) {
		const schema = fields[key];
		if (schema !== undefined) {
			mapped[key] = fromPiSchema(schema, { identifier: key });
		}
	}
	return Schema.Struct(mapped) as Schema.Struct<PiSchemaStructFields<T>>;
}

export type CanMap<TTick extends string = string> = Readonly<Record<TTick, boolean>>;

export interface ChordReadSnapshot<TData, TTick extends string = string> {
	readonly data: TData;
	readonly can: CanMap<TTick>;
}

type CanSchemaOf<TTicks extends ReadonlyArray<string> | undefined> = TTicks extends readonly [string, ...Array<string>]
	? Schema.Struct<{ readonly [K in TTicks[number]]: Schema.Boolean }>
	: Schema.$Record<Schema.String, Schema.Boolean>;

function buildCanSchema<const TTicks extends ReadonlyArray<string> | undefined>(
	tickNames: TTicks,
): CanSchemaOf<TTicks> {
	if (tickNames !== undefined && tickNames.length > 0) {
		const fields: Record<string, Schema.Boolean> = {};
		for (const tick of tickNames) {
			fields[tick] = Schema.Boolean;
		}
		return Schema.Struct(fields) as CanSchemaOf<TTicks>;
	}
	return Schema.Record(Schema.String, Schema.Boolean) as CanSchemaOf<TTicks>;
}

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
	const dataSchema = Schema.isSchema(readSchemasOrData) ? readSchemasOrData : piSchemaStruct(readSchemasOrData);
	const canSchema = buildCanSchema(tickNames);
	return Schema.Struct({
		data: dataSchema,
		can: canSchema,
	});
}
