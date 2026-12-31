// Internal AST preparation and Draft-2020-12 -> Chord `snapshot.js` JSON Schema
// normalizer extracted from `src/schema.ts`.

import type { Schema as PiSchema } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";

/** Pure identity metadata map preserving original PiSchema definitions for lossless round-trips. */
export const ORIGIN_PI_SCHEMAS = new WeakMap<SchemaAST.AST, PiSchema>();

const UNSUPPORTED_CHORD_KEYWORDS = new Set([
	"$schema",
	"contentEncoding",
	"contentMediaType",
	"contentSchema",
	"$anchor",
	"$dynamicRef",
	"$dynamicAnchor",
	"unevaluatedProperties",
	"unevaluatedItems",
]);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isEffectNumberEncodingUnion(anyOf: ReadonlyArray<unknown>): boolean {
	if (anyOf.length !== 2) return false;
	const hasNumberBranch = anyOf.some(
		(branch) => isPlainRecord(branch) && branch.type === "number" && Object.keys(branch).length === 1,
	);
	if (!hasNumberBranch) return false;
	return anyOf.some((branch) => {
		if (!isPlainRecord(branch) || branch.type !== "string" || !Array.isArray(branch.enum)) return false;
		if (branch.enum.length !== 3) return false;
		const sorted = [...branch.enum].sort();
		return sorted[0] === "-Infinity" && sorted[1] === "Infinity" && sorted[2] === "NaN";
	});
}

function extractRestRecordValueSchema(member: unknown): unknown | undefined {
	if (!isPlainRecord(member)) return undefined;
	const keys = Object.keys(member);
	if (keys.some((k) => k !== "type" && k !== "patternProperties")) return undefined;
	if (!isPlainRecord(member.patternProperties)) return undefined;
	const ppKeys = Object.keys(member.patternProperties);
	if (ppKeys.length !== 1 || ppKeys[0] !== "^.*$") return undefined;
	return member.patternProperties["^.*$"];
}

function isPureOpenWildcardRecord(out: Record<string, unknown>): boolean {
	if ("properties" in out) return false;
	if (!isPlainRecord(out.patternProperties)) return false;
	const ppKeys = Object.keys(out.patternProperties);
	return ppKeys.length === 1 && ppKeys[0] === "^.*$";
}

/**
 * Recursively normalizes an Effect `Schema.toJsonSchemaDocument` node into
 * Chord's strict contract vocabulary (`dist/contracts/snapshot.js`) and
 * `@earendil-works/pi-schema` runtime semantics:
 * - strips unsupported Draft-2020-12 keywords (`$schema`, `content*`, `$anchor`, `$dynamic*`, `unevaluated*`)
 * - inlines lossless `fromPiSchema` placeholder `$ref`s into their original PiSchema
 * - maps `not: {}` -> `false` and `not: { type: "null" }` -> closed empty object `{ type: "object", properties: {}, additionalProperties: false }`
 * - collapses Effect 4's `Schema.Number` `anyOf` (with `"NaN"`/`"Infinity"` strings) -> `{ type: "number" }`
 * - maps `oneOf` -> `anyOf`
 * - maps open record objects (`additionalProperties: { ... }` without `properties`) -> `patternProperties: { "^.*$": ... }`
 * - merges `StructWithRest` `allOf` wildcard records into negated-key `patternProperties`
 * - closes struct and pattern-keyed objects (`additionalProperties: false`) so Chord `snapshotArguments` passes
 */
export function normalizeChordJsonSchema(
	node: unknown,
	placeholders?: ReadonlyMap<string, PiSchema>,
	extraDefs?: Record<string, unknown>,
): unknown {
	if (typeof node === "boolean") return node;
	if (!isPlainRecord(node)) return node;

	const recurse = (child: unknown): unknown => normalizeChordJsonSchema(child, placeholders, extraDefs);

	// Inline lossless `fromPiSchema(...)` placeholder references before vocabulary normalization.
	if (
		placeholders !== undefined &&
		typeof node.$ref === "string" &&
		node.$ref.startsWith("#/$defs/") &&
		Object.keys(node).length === 1
	) {
		const defKey = node.$ref.slice("#/$defs/".length);
		const origin = placeholders.get(defKey);
		if (origin !== undefined) {
			const normalizedOrigin = normalizeChordJsonSchema(origin, placeholders, extraDefs);
			if (isPlainRecord(normalizedOrigin)) {
				if (isPlainRecord(normalizedOrigin.$defs) && extraDefs !== undefined) {
					for (const [k, v] of Object.entries(normalizedOrigin.$defs)) {
						extraDefs[k] = v;
					}
					const { $defs: _, ...rest } = normalizedOrigin;
					return rest;
				}
				return normalizedOrigin;
			}
			return normalizedOrigin;
		}
	}

	const out: Record<string, unknown> = {};
	let isEmptyObjectFromNotNull = false;
	let rawPropertyNames: unknown;

	// Handle Effect 4's `not: {}` (`Never`) and `not: { type: "null" }` (`Schema.Struct({})`) encodings.
	// Note: Pi Roam's `checkValue` keys a `WeakMap` by schema object, so `Schema.Never` emits
	// `{ allOf: [false] }` rather than bare boolean `false` (gives "/: no value is allowed here").
	if (isPlainRecord(node.not)) {
		const notKeys = Object.keys(node.not);
		if (notKeys.length === 0) {
			return { allOf: [false] };
		}
		if (notKeys.length === 1 && node.not.type === "null") {
			isEmptyObjectFromNotNull = true;
		}
	}

	for (const [key, value] of Object.entries(node)) {
		if (UNSUPPORTED_CHORD_KEYWORDS.has(key)) continue;
		if (key === "not" && isEmptyObjectFromNotNull) continue;
		if (key === "propertyNames") {
			rawPropertyNames = value;
			continue;
		}
		if (key === "oneOf" && Array.isArray(value)) {
			const existingAnyOf = Array.isArray(out.anyOf) ? out.anyOf : [];
			out.anyOf = [...existingAnyOf, ...value.map(recurse)];
			continue;
		}
		if (key === "anyOf" && Array.isArray(value)) {
			const existingAnyOf = Array.isArray(out.anyOf) ? out.anyOf : [];
			out.anyOf = [...existingAnyOf, ...value.map(recurse)];
			continue;
		}
		if ((key === "allOf" || key === "prefixItems") && Array.isArray(value)) {
			out[key] = value.map(recurse);
			continue;
		}
		if (key === "items") {
			out.items = Array.isArray(value) ? value.map(recurse) : recurse(value);
			continue;
		}
		if (key === "additionalItems") {
			out.additionalItems = recurse(value);
			continue;
		}
		if ((key === "properties" || key === "patternProperties" || key === "$defs") && isPlainRecord(value)) {
			const mapped: Record<string, unknown> = {};
			for (const [propKey, propSchema] of Object.entries(value)) {
				if (key === "$defs" && placeholders?.has(propKey)) continue;
				mapped[propKey] = recurse(propSchema);
			}
			if (key !== "$defs" || Object.keys(mapped).length > 0) {
				out[key] = mapped;
			}
			continue;
		}
		if (key === "additionalProperties") {
			out.additionalProperties = typeof value === "boolean" ? value : recurse(value);
			continue;
		}
		out[key] = value;
	}

	if (isEmptyObjectFromNotNull) {
		out.type = "object";
		out.properties = {};
		out.additionalProperties = false;
		return out;
	}

	// Collapse Effect 4's non-JSON `Schema.Number` `anyOf` union -> `{ type: "number" }`.
	if (Array.isArray(out.anyOf) && isEffectNumberEncodingUnion(out.anyOf)) {
		delete out.anyOf;
		out.type = "number";
	}

	// Lower `propertyNames: { pattern }` on pure record objects without `properties`.
	if (
		isPlainRecord(rawPropertyNames) &&
		typeof rawPropertyNames.pattern === "string" &&
		!("properties" in out) &&
		!("patternProperties" in out)
	) {
		const valueSchema =
			isPlainRecord(out.additionalProperties) || typeof out.additionalProperties === "boolean"
				? out.additionalProperties
				: {};
		delete out.additionalProperties;
		out.type = "object";
		out.patternProperties = { [rawPropertyNames.pattern]: valueSchema };
		out.additionalProperties = false;
		return out;
	}

	const hasProperties = "properties" in out;
	let hasPatternProperties = "patternProperties" in out;
	const isObject = out.type === "object" || hasProperties || hasPatternProperties;

	// Merge `StructWithRest` `allOf` wildcard record entries into negated-key `patternProperties`
	// so `pi-schema`'s `openObject` never validates declared `properties` against the rest value schema.
	if (hasProperties && isPlainRecord(out.properties) && Array.isArray(out.allOf)) {
		const remainingAllOf: Array<unknown> = [];
		const propKeys = Object.keys(out.properties);
		const existingPP = isPlainRecord(out.patternProperties) ? { ...out.patternProperties } : {};
		let mergedRest = false;

		for (const member of out.allOf) {
			const restValueSchema = extractRestRecordValueSchema(member);
			if (restValueSchema !== undefined) {
				const pattern = propKeys.length > 0 ? `^(?!(?:${propKeys.map(escapeRegExp).join("|")})$).*$` : "^.*$";
				existingPP[pattern] = restValueSchema;
				mergedRest = true;
			} else {
				remainingAllOf.push(member);
			}
		}

		if (mergedRest) {
			out.patternProperties = existingPP;
			hasPatternProperties = true;
			if (remainingAllOf.length === 0) {
				delete out.allOf;
			} else {
				out.allOf = remainingAllOf;
			}
		}
	}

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

	// Close struct objects and constrained `patternProperties` objects (`additionalProperties: false`)
	// because Effect 4 emits `"additionalProperties": true` and Chord `snapshotArguments` requires closed objects.
	if (
		isObject &&
		!isPureOpenWildcardRecord(out) &&
		(out.additionalProperties === undefined || out.additionalProperties === true)
	) {
		out.additionalProperties = false;
	}

	return out;
}

function withOptionalContext(target: SchemaAST.AST, sourceContext: SchemaAST.Context | undefined): SchemaAST.AST {
	const nextContext = new SchemaAST.Context(
		true,
		sourceContext?.isMutable ?? false,
		sourceContext?.constructorDefault,
		sourceContext?.annotations,
	);
	switch (target._tag) {
		case "Objects":
			return new SchemaAST.Objects(
				target.propertySignatures,
				target.indexSignatures,
				target.annotations,
				target.checks,
				target.encoding,
				nextContext,
				target.encodingChecks,
			);
		case "Arrays":
			return new SchemaAST.Arrays(
				target.isMutable,
				target.elements,
				target.rest,
				target.annotations,
				target.checks,
				target.encoding,
				nextContext,
				target.encodingChecks,
			);
		case "Union":
			return new SchemaAST.Union(
				target.types,
				target.options,
				target.annotations,
				target.checks,
				target.encoding,
				nextContext,
				target.encodingChecks,
			);
		case "Declaration":
			return new SchemaAST.Declaration(
				target.typeParameters,
				target.run,
				target.annotations,
				target.checks,
				target.encoding,
				nextContext,
				target.encodingChecks,
				target.encodingRun,
			);
		case "Suspend":
			return new SchemaAST.Suspend(target.thunk, target.annotations, target.checks, target.encoding, nextContext);
		default:
			return Schema.optionalKey(Schema.make(target)).ast;
	}
}

/**
 * Prepares an Effect 4 `SchemaAST.AST` for Chord JSON Schema generation:
 * 1. Tags `fromPiSchema(...)` declarations with unique placeholder identifiers
 *    so their exact original `PiSchema` definitions can be inlined losslessly.
 * 2. Strips `Undefined` from `Schema.optional(T)` (`optionalKey(Union([T, Undefined]))`)
 *    so Chord accepts omitted keys without accepting `null` (which Effect 4 rejects).
 */
export function prepareAstForPiJsonSchema(root: SchemaAST.AST): {
	readonly ast: SchemaAST.AST;
	readonly placeholders: ReadonlyMap<string, PiSchema>;
} {
	const placeholders = new Map<string, PiSchema>();
	const memo = new Map<SchemaAST.AST, SchemaAST.AST>();
	let counter = 0;

	const rewrite = (ast: SchemaAST.AST): SchemaAST.AST => {
		const cached = memo.get(ast);
		if (cached !== undefined) return cached;

		if (ast._tag === "Declaration") {
			const origin = ORIGIN_PI_SCHEMAS.get(ast);
			if (origin !== undefined) {
				counter += 1;
				const id = `__pi_origin_${counter}__`;
				placeholders.set(id, origin);
				const next = new SchemaAST.Declaration(
					ast.typeParameters,
					ast.run,
					{ ...ast.annotations, identifier: id },
					ast.checks,
					ast.encoding,
					ast.context,
					ast.encodingChecks,
					ast.encodingRun,
				);
				memo.set(ast, next);
				return next;
			}
			memo.set(ast, ast);
			return ast;
		}

		if (ast._tag === "Objects") {
			let changed = false;
			const nextProps = ast.propertySignatures.map((ps) => {
				let nextType = ps.type;
				if (SchemaAST.isOptional(nextType) && nextType._tag === "Union") {
					const nonUndefined = nextType.types.filter((member) => member._tag !== "Undefined");
					if (nonUndefined.length !== nextType.types.length && nonUndefined.length > 0) {
						const rewrittenMembers = nonUndefined.map(rewrite);
						const inner =
							rewrittenMembers.length === 1
								? rewrittenMembers[0]!
								: new SchemaAST.Union(
										rewrittenMembers,
										nextType.options,
										nextType.annotations,
										nextType.checks,
										nextType.encoding,
										undefined,
										nextType.encodingChecks,
									);
						nextType = withOptionalContext(inner, nextType.context);
						changed = true;
						return new SchemaAST.PropertySignature(ps.name, nextType);
					}
				}
				const rewritten = rewrite(nextType);
				if (rewritten !== nextType) {
					changed = true;
					return new SchemaAST.PropertySignature(ps.name, rewritten);
				}
				return ps;
			});

			const nextIndexes = ast.indexSignatures.map((idx) => {
				const rewritten = rewrite(idx.type);
				if (rewritten !== idx.type) {
					changed = true;
					return new SchemaAST.IndexSignature(idx.parameter, rewritten);
				}
				return idx;
			});

			if (!changed) {
				memo.set(ast, ast);
				return ast;
			}
			const next = new SchemaAST.Objects(
				nextProps,
				nextIndexes,
				ast.annotations,
				ast.checks,
				ast.encoding,
				ast.context,
				ast.encodingChecks,
			);
			memo.set(ast, next);
			return next;
		}

		if (ast._tag === "Arrays") {
			let changed = false;
			const nextElements = ast.elements.map((el) => {
				const rewritten = rewrite(el);
				if (rewritten !== el) changed = true;
				return rewritten;
			});
			const nextRest = ast.rest.map((el) => {
				const rewritten = rewrite(el);
				if (rewritten !== el) changed = true;
				return rewritten;
			});
			if (!changed) {
				memo.set(ast, ast);
				return ast;
			}
			const next = new SchemaAST.Arrays(
				ast.isMutable,
				nextElements,
				nextRest,
				ast.annotations,
				ast.checks,
				ast.encoding,
				ast.context,
				ast.encodingChecks,
			);
			memo.set(ast, next);
			return next;
		}

		if (ast._tag === "Union") {
			let changed = false;
			const nextTypes = ast.types.map((member) => {
				const rewritten = rewrite(member);
				if (rewritten !== member) changed = true;
				return rewritten;
			});
			if (!changed) {
				memo.set(ast, ast);
				return ast;
			}
			const next = new SchemaAST.Union(
				nextTypes,
				ast.options,
				ast.annotations,
				ast.checks,
				ast.encoding,
				ast.context,
				ast.encodingChecks,
			);
			memo.set(ast, next);
			return next;
		}

		if (ast._tag === "Suspend") {
			const lazySuspend = new SchemaAST.Suspend(
				() => rewrite(ast.thunk()),
				ast.annotations,
				ast.checks,
				ast.encoding,
				ast.context,
			);
			memo.set(ast, lazySuspend);
			return lazySuspend;
		}

		memo.set(ast, ast);
		return ast;
	};

	return { ast: rewrite(root), placeholders };
}
