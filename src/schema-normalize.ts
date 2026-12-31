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
	// TODO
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
	// TODO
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
	// TODO
}
