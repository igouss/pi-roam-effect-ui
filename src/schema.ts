// Single-source schema bridge: compiles `effect/Schema` to Chord's strict JSON
// Schema dialect (`toPiSchema`) and wraps existing `@earendil-works/pi-schema`
// contracts losslessly as `effect/Schema` codecs (`fromPiSchema`).

import {
	checkValue,
	EpochMs,
	GroupId,
	type JsonValue,
	KeptFrom,
	KindName,
	MessageSchema,
	PersonId,
	type Schema as PiSchema,
	SessionId,
	ThingId,
	ThingOrWorkspaceId,
	unknown,
	ViewId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";

/** Allowed JSON Schema keywords in Chord's `contracts/snapshot.js`. */
const CHORD_KEYWORDS = new Set([
	"additionalProperties",
	"additionalItems",
	"anyOf",
	"allOf",
	"prefixItems",
	"items",
	"properties",
	"patternProperties",
	"$defs",
	"type",
	"required",
	"enum",
	"const",
	"default",
	"$ref",
	"$id",
	"pattern",
	"format",
	"minLength",
	"maxLength",
	"minimum",
	"maximum",
	"exclusiveMinimum",
	"exclusiveMaximum",
	"multipleOf",
	"minItems",
	"maxItems",
	"uniqueItems",
	"minProperties",
	"maxProperties",
	"readOnly",
	"writeOnly",
	"title",
	"description",
	"examples",
	"$comment",
	"deprecated",
]);

const PI_REF_KEY = "x-eui-pi-ref";
const EMPTY_OBJ_KEY = "x-eui-empty-obj";

/** Preserves the exact original `PiSchema` attached to `fromPiSchema(...)` ASTs. */
const ORIGIN_PI_SCHEMAS = new WeakMap<SchemaAST.AST, PiSchema>();

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isNonFiniteNumberBranch = (x: unknown): boolean =>
	isPlainObject(x) &&
	x.type === "string" &&
	Array.isArray(x.enum) &&
	x.enum.length === 3 &&
	x.enum.includes("Infinity") &&
	x.enum.includes("-Infinity") &&
	x.enum.includes("NaN");

const stripEffectNonFiniteBranch = (branches: ReadonlyArray<unknown>): ReadonlyArray<unknown> | undefined => {
	const hasNumber = branches.some((x) => isPlainObject(x) && x.type === "number");
	if (!hasNumber) return undefined;
	const filtered = branches.filter((x) => !isNonFiniteNumberBranch(x));
	return filtered.length < branches.length ? filtered : undefined;
};

const extractOpenRecordValue = (branch: unknown): unknown | undefined => {
	if (!isPlainObject(branch)) return undefined;
	if (branch.type !== "object" || "properties" in branch || "patternProperties" in branch) return undefined;
	return isPlainObject(branch.additionalProperties) ? branch.additionalProperties : undefined;
};

/**
 * Prepares an Effect 4 AST before `Schema.toJsonSchemaDocument`:
 * 1. Marks `fromPiSchema(...)` leaves so their exact `PiSchema` round-trips.
 * 2. Marks empty `Schema.Struct({})` leaves so they compile to closed `{ type: "object", properties: {}, additionalProperties: false }`.
 * 3. Strips `Undefined` from `Schema.optional(T)` property unions so optional properties don't widen to `null`.
 */
function prepareAst(root: SchemaAST.AST): {
	readonly ast: SchemaAST.AST;
	readonly origins: ReadonlyMap<string, PiSchema>;
} {
	const origins = new Map<string, PiSchema>();
	const seen = new Map<SchemaAST.AST, SchemaAST.AST>();
	let nextId = 0;

	const withOptional = (target: SchemaAST.AST): SchemaAST.AST =>
		target.context?.isOptional ? target : Schema.optionalKey(Schema.make(target)).ast;

	const walk = (ast: SchemaAST.AST): SchemaAST.AST => {
		const cached = seen.get(ast);
		if (cached !== undefined) return cached;

		const origin = ORIGIN_PI_SCHEMAS.get(ast);
		if (origin !== undefined) {
			const id = `p${nextId++}`;
			origins.set(id, origin);
			const marker = new SchemaAST.String({ [PI_REF_KEY]: id }, undefined, undefined, ast.context);
			seen.set(ast, marker);
			return marker;
		}

		if (ast._tag === "Objects" && ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0) {
			const marker = new SchemaAST.String(
				{ ...(ast.annotations ?? {}), [EMPTY_OBJ_KEY]: true },
				undefined,
				undefined,
				ast.context,
			);
			seen.set(ast, marker);
			return marker;
		}

		if (ast._tag === "Suspend") {
			const suspended = new SchemaAST.Suspend(
				() => walk(ast.thunk()),
				ast.annotations,
				ast.checks,
				ast.encoding,
				ast.context,
			);
			seen.set(ast, suspended);
			return suspended;
		}

		if (ast._tag === "Objects") {
			const props = ast.propertySignatures.map((ps) => {
				let type = ps.type;
				if (type.context?.isOptional && type._tag === "Union") {
					const nonUndef = type.types.filter((t) => t._tag !== "Undefined");
					if (nonUndef.length < type.types.length) {
						const stripped =
							nonUndef.length === 0
								? new SchemaAST.Never(undefined, undefined, undefined, type.context)
								: nonUndef.length === 1
									? withOptional(nonUndef[0]!)
									: new SchemaAST.Union(nonUndef, undefined, type.annotations, type.checks, type.encoding, type.context);
						type = stripped;
					}
				}
				const nextType = walk(type);
				return nextType === ps.type ? ps : new SchemaAST.PropertySignature(ps.name, nextType);
			});
			const indices = ast.indexSignatures.map((idx) => {
				const param = walk(idx.parameter);
				const val = walk(idx.type);
				return param === idx.parameter && val === idx.type ? idx : new SchemaAST.IndexSignature(param, val);
			});
			const changed =
				props.some((p, i) => p !== ast.propertySignatures[i]) ||
				indices.some((idx, i) => idx !== ast.indexSignatures[i]);
			const out = changed
				? new SchemaAST.Objects(props, indices, ast.annotations, ast.checks, ast.encoding, ast.context)
				: ast;
			seen.set(ast, out);
			return out;
		}

		if (ast._tag === "Arrays") {
			const elements = ast.elements.map(walk);
			const rest = ast.rest.map(walk);
			const changed =
				elements.some((e, i) => e !== ast.elements[i]) || rest.some((r, i) => r !== ast.rest[i]);
			const out = changed
				? new SchemaAST.Arrays(ast.isMutable, elements, rest, ast.annotations, ast.checks, ast.encoding, ast.context)
				: ast;
			seen.set(ast, out);
			return out;
		}

		if (ast._tag === "Union") {
			const types = ast.types.map(walk);
			const changed = types.some((t, i) => t !== ast.types[i]);
			const out = changed
				? new SchemaAST.Union(types, undefined, ast.annotations, ast.checks, ast.encoding, ast.context)
				: ast;
			seen.set(ast, out);
			return out;
		}

		seen.set(ast, ast);
		return ast;
	};

	return { ast: walk(root), origins };
}

function normalizeNode(node: unknown, origins: ReadonlyMap<string, PiSchema>): unknown {
	if (node === false) return { allOf: [false] };
	if (node === true || !isPlainObject(node)) return node;

	if (typeof node[PI_REF_KEY] === "string") {
		const origin = origins.get(node[PI_REF_KEY]);
		if (origin !== undefined) return origin;
	}

	if (node[EMPTY_OBJ_KEY] === true) {
		const out: Record<string, unknown> = { type: "object", properties: {}, additionalProperties: false };
		for (const key of ["title", "description", "examples", "$comment", "deprecated"]) {
			if (key in node) out[key] = node[key];
		}
		return out;
	}

	// Effect `Schema.Never` emits `{ not: {} }`.
	if (isPlainObject(node.not) && Object.keys(node.not).length === 0) {
		return { allOf: [false] };
	}

	const rawBranches = Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : undefined;
	if (rawBranches !== undefined) {
		const stripped = stripEffectNonFiniteBranch(rawBranches);
		if (stripped !== undefined) {
			if (stripped.length === 1) {
				const single = normalizeNode(stripped[0], origins);
				if (isPlainObject(single)) {
					const out: Record<string, unknown> = { ...single };
					for (const [k, v] of Object.entries(node)) {
						if (k !== "anyOf" && k !== "oneOf" && CHORD_KEYWORDS.has(k) && !(k in out)) out[k] = v;
					}
					return out;
				}
				return single;
			}
			const out: Record<string, unknown> = {
				anyOf: stripped.map((v) => normalizeNode(v, origins)),
			};
			for (const [k, v] of Object.entries(node)) {
				if (k !== "anyOf" && k !== "oneOf" && CHORD_KEYWORDS.has(k)) out[k] = v;
			}
			return out;
		}
	}

	const out: Record<string, unknown> = {};
	let liftedRestValue: Option.Option<unknown> = Option.none();

	for (const [rawKey, value] of Object.entries(node)) {
		const key = rawKey === "oneOf" ? "anyOf" : rawKey;
		if (!CHORD_KEYWORDS.has(key)) continue;

		if (key === "properties" || key === "patternProperties" || key === "$defs") {
			if (!isPlainObject(value)) continue;
			const map: Record<string, unknown> = {};
			for (const [mk, mv] of Object.entries(value)) {
				map[mk] = normalizeNode(mv, origins);
			}
			out[key] = map;
		} else if (key === "anyOf" || key === "prefixItems") {
			if (Array.isArray(value)) out[key] = value.map((v) => normalizeNode(v, origins));
		} else if (key === "allOf") {
			if (!Array.isArray(value)) continue;
			const kept: unknown[] = [];
			for (const branch of value) {
				const restVal = "properties" in node ? extractOpenRecordValue(branch) : undefined;
				if (restVal !== undefined) {
					liftedRestValue = Option.some(normalizeNode(restVal, origins));
				} else {
					kept.push(normalizeNode(branch, origins));
				}
			}
			if (kept.length > 0) out.allOf = kept;
		} else if (key === "items") {
			out.items = Array.isArray(value)
				? value.map((v) => normalizeNode(v, origins))
				: normalizeNode(value, origins);
		} else if (key === "additionalProperties" || key === "additionalItems") {
			out[key] = typeof value === "boolean" ? value : normalizeNode(value, origins);
		} else {
			out[key] = value;
		}
	}

	// Open `Schema.Record(Schema.String, V)` -> Chord `patternProperties: { "^.*$": V }`.
	if (
		out.type === "object" &&
		!("properties" in out) &&
		!("patternProperties" in out) &&
		isPlainObject(out.additionalProperties)
	) {
		out.patternProperties = { "^.*$": out.additionalProperties };
		delete out.additionalProperties;
	}

	// `Schema.StructWithRest(Struct(...), [Record(String, V)])` -> negative-lookahead pattern + closed object.
	if (Option.isSome(liftedRestValue) && isPlainObject(out.properties)) {
		const propNames = Object.keys(out.properties);
		const pattern = propNames.length > 0 ? `^(?!(?:${propNames.map(escapeRegExp).join("|")})$).*$` : "^.*$";
		const existing = isPlainObject(out.patternProperties) ? out.patternProperties : {};
		out.patternProperties = { ...existing, [pattern]: liftedRestValue.value };
		out.additionalProperties = false;
	}

	// Close object schemas for Chord's `isOpenObject` check and reject unmatched keys on patterned records.
	const isPureWildcardRecord =
		"patternProperties" in out &&
		!("properties" in out) &&
		isPlainObject(out.patternProperties) &&
		Object.keys(out.patternProperties).length === 1 &&
		"^.*$" in out.patternProperties;
	const isObject = out.type === "object" || "properties" in out || "patternProperties" in out;
	if (isObject && !isPureWildcardRecord && out.additionalProperties !== false) {
		out.additionalProperties = false;
	}

	return out;
}

/** Compiles an `effect/Schema` into a Chord-compatible `@earendil-works/pi-schema` contract schema. */
export function toPiSchema<S extends Schema.Top>(schema: S): PiSchema<S["Type"]> {
	const direct = ORIGIN_PI_SCHEMAS.get(schema.ast);
	if (direct !== undefined) return direct as PiSchema<S["Type"]>;

	const { ast, origins } = prepareAst(schema.ast);
	const doc = Schema.toJsonSchemaDocument(Schema.make(ast), {
		includeAnnotationKey: (k) => k === PI_REF_KEY || k === EMPTY_OBJ_KEY,
	});
	const normalized = normalizeNode(doc.schema, origins) as Record<string, unknown>;
	const defEntries = Object.entries(doc.definitions ?? {});
	if (defEntries.length > 0) {
		const defs: Record<string, unknown> = isPlainObject(normalized.$defs) ? { ...normalized.$defs } : {};
		for (const [k, v] of defEntries) {
			defs[k] = normalizeNode(v, origins);
		}
		normalized.$defs = defs;
	}
	return normalized as unknown as PiSchema<S["Type"]>;
}

/** Wraps an existing `@earendil-works/pi-schema` as a lossless `effect/Schema` codec (round-trips through `toPiSchema`). */
export function fromPiSchema<T>(
	piSchema: PiSchema<T>,
	options?: { readonly identifier?: string },
): Schema.Codec<T, T, never, never> {
	const base = Schema.declare<T>((u): u is T => checkValue(piSchema, u) === undefined);
	const codec: Schema.Codec<T, T, never, never> = options?.identifier
		? base.annotate({ identifier: options.identifier })
		: base;
	ORIGIN_PI_SCHEMAS.set(codec.ast, piSchema);
	return codec;
}

function isJsonValue(u: unknown): u is JsonValue {
	if (u === null) return true;
	const t = typeof u;
	if (t === "string" || t === "boolean") return true;
	if (t === "number") return Number.isFinite(u);
	if (Array.isArray(u)) return u.every(isJsonValue);
	if (t === "object") {
		const proto = Object.getPrototypeOf(u);
		if (proto !== Object.prototype && proto !== null) return false;
		for (const v of Object.values(u as Record<string, unknown>)) {
			if (!isJsonValue(v)) return false;
		}
		return true;
	}
	return false;
}

/** Canonical lossless `effect/Schema` codecs for Pi Roam's built-in branded schemas. */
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
export const PiMessageDataSchema = fromPiSchema(MessageSchema, { identifier: "MessageData" });
export const PiJsonValueSchema: Schema.Codec<JsonValue, JsonValue, never, never> = (() => {
	const codec: Schema.Codec<JsonValue, JsonValue, never, never> = Schema.declare<JsonValue>(isJsonValue).annotate({
		identifier: "JsonValue",
	});
	ORIGIN_PI_SCHEMAS.set(codec.ast, unknown());
	return codec;
})();
