import { checkValue, equal, type Schema as PiSchema, type Static, unsafe } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";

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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * Recursively normalizes an Effect `Schema.toJsonSchemaDocument` node into
 * Chord's strict contract vocabulary (`dist/contracts/snapshot.js`):
 * - strips `$schema`
 * - maps `oneOf` -> `anyOf`
 * - maps open record objects (`additionalProperties: { ... }` without `properties`)
 *   to `patternProperties: { "^.*$": ... }`
 * - closes struct objects (`additionalProperties: false`) so Chord `method({ accepts })` passes
 */
function normalizeChordJsonSchema(node: unknown): unknown {
	if (typeof node === "boolean") return node;
	if (!isPlainRecord(node)) return node;

	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(node)) {
		if (key === "$schema") continue;
		if (key === "oneOf" && Array.isArray(value)) {
			const existingAnyOf = Array.isArray(out.anyOf) ? out.anyOf : [];
			out.anyOf = [...existingAnyOf, ...value.map(normalizeChordJsonSchema)];
			continue;
		}
		if (key === "anyOf" && Array.isArray(value)) {
			const existingAnyOf = Array.isArray(out.anyOf) ? out.anyOf : [];
			out.anyOf = [...existingAnyOf, ...value.map(normalizeChordJsonSchema)];
			continue;
		}
		if ((key === "allOf" || key === "prefixItems") && Array.isArray(value)) {
			out[key] = value.map(normalizeChordJsonSchema);
			continue;
		}
		if (key === "items") {
			out.items = Array.isArray(value) ? value.map(normalizeChordJsonSchema) : normalizeChordJsonSchema(value);
			continue;
		}
		if (key === "additionalItems") {
			out.additionalItems = normalizeChordJsonSchema(value);
			continue;
		}
		if ((key === "properties" || key === "patternProperties" || key === "$defs") && isPlainRecord(value)) {
			const mapped: Record<string, unknown> = {};
			for (const [propKey, propSchema] of Object.entries(value)) {
				mapped[propKey] = normalizeChordJsonSchema(propSchema);
			}
			out[key] = mapped;
			continue;
		}
		if (key === "additionalProperties") {
			out.additionalProperties = typeof value === "boolean" ? value : normalizeChordJsonSchema(value);
			continue;
		}
		out[key] = value;
	}

	const hasProperties = "properties" in out;
	const hasPatternProperties = "patternProperties" in out;
	const isObject = out.type === "object" || hasProperties;

	// Open record schema (`Schema.Record(Schema.String, V)`): convert to patternProperties
	// so Chord's `isOpenObject` recognizes it as a record and allows it in method args.
	if (isObject && !hasProperties && !hasPatternProperties) {
		if (isPlainRecord(out.additionalProperties)) {
			const valueSchema = out.additionalProperties;
			delete out.additionalProperties;
			out.type = "object";
			out.patternProperties = { "^.*$": valueSchema };
			return out;
		}
		if (out.additionalProperties === undefined || out.additionalProperties === true) {
			delete out.additionalProperties;
			out.type = "object";
			out.patternProperties = { "^.*$": {} };
			return out;
		}
	}

	// Struct/object schema: close `additionalProperties: false` when omitted or open (`true`)
	// because Effect 4 emits `"additionalProperties": true` for `Schema.Struct(...)`.
	if (
		isObject &&
		!hasPatternProperties &&
		(out.additionalProperties === undefined || out.additionalProperties === true)
	) {
		out.additionalProperties = false;
	}

	return out;
}

/**
 * Compiles an `effect/Schema` directly into a Chord/Pi Roam `PiSchema<S["Encoded"]>`
 * via `Schema.toJsonSchemaDocument`, normalizing to Chord's snapshot vocabulary.
 * Makes `effect/Schema` and `@alchemy.run/domain` the single full-stack source of truth.
 */
export function toPiSchema<S extends Schema.Top>(schema: S): PiSchema<S["Encoded"]> {
	const doc = Schema.toJsonSchemaDocument(schema);
	const root = normalizeChordJsonSchema(doc.schema);
	const defsEntries = Object.entries(doc.definitions);
	if (isPlainRecord(root) && defsEntries.length > 0) {
		const existingDefs = isPlainRecord(root.$defs) ? root.$defs : {};
		const mergedDefs: Record<string, unknown> = { ...existingDefs };
		for (const [defName, defSchema] of defsEntries) {
			mergedDefs[defName] = normalizeChordJsonSchema(defSchema);
		}
		return unsafe<S["Encoded"]>({ ...root, $defs: mergedDefs });
	}
	return unsafe<S["Encoded"]>(root as PiSchema);
}

/**
 * Wraps a `@earendil-works/pi-schema` definition as an `effect/Schema` codec
 * with `DecodingServices = never` and `EncodingServices = never` (satisfying
 * `Query.Service.NoServices`).
 */
export function fromPiSchema<S extends PiSchema>(
	piSchema: S,
	options?: FromPiSchemaOptions,
): Schema.declare<Static<S>> {
	const label = options?.identifier ?? defaultIdentifier(piSchema);
	return Schema.declare<Static<S>>((u): u is Static<S> => checkValue(piSchema, u) === undefined, {
		identifier: label,
		expected: label,
		toEquivalence: () => (a, b) => equal(a, b),
		toCodecJson: () => undefined,
	});
}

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
