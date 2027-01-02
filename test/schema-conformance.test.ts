// Exhaustive Chord `snapshot.js` + `pi-schema` `checkValue` conformance suite
// verifying every tricky Effect 4 Schema AST construct against real Chord
// `Contract.fingerprint` (input, state, closed method args, method returns).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	checkValue,
	EpochMs,
	GroupId,
	KeptFrom,
	KindName,
	method,
	PersonId,
	type Schema as PiSchema,
	plugin,
	SessionId,
	ThingId,
	ThingOrWorkspaceId,
	ViewId,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { InspectorConfigSchema } from "../plugins/effect-ui-devtools/contract.ts";
import { StoredDomainSnapshotSchema } from "../src/domain/types.ts";
import {
	fromPiSchema,
	PiEpochMsSchema,
	PiGroupIdSchema,
	PiKeptFromSchema,
	PiKindNameSchema,
	PiPersonIdSchema,
	PiSessionIdSchema,
	PiThingIdSchema,
	PiThingOrWorkspaceIdSchema,
	PiViewIdSchema,
	PiWorkspaceIdSchema,
	toPiSchema,
} from "../src/schema.ts";

const probePlugin = plugin("igouss.schema-conformance");
const label = { namespace: "igouss.schema-conformance", key: "read", params: [] };

function assertContractFingerprint(name: string, effectSchema: Schema.Top): PiSchema {
	const pi = toPiSchema(effectSchema);
	const wrappedArgs = toPiSchema(Schema.Struct({ payload: effectSchema }));
	const kind = probePlugin.thing(name, {
		version: 1,
		input: pi,
		state: { val: pi },
		methods: {
			echo: method(wrappedArgs, pi),
		},
		ticks: {
			read: { label, atLeast: viewer, gives: ["val", "echo"] },
		},
	});
	assert.ok(kind.contract.fingerprint.length > 0, `${name} contract fingerprint must succeed`);
	return pi;
}

describe("Schema conformance — Chord snapshot.js & pi-schema checkValue parity", () => {
	it("compiles empty Struct({}) and annotated empty structs to closed empty objects", () => {
		const plain = assertContractFingerprint("empty-struct", Schema.Struct({}));
		const annotated = assertContractFingerprint(
			"annotated-empty-struct",
			Schema.Struct({}).annotate({ description: "Empty payload" }),
		);

		assert.deepEqual(plain, { type: "object", properties: {}, additionalProperties: false });
		assert.deepEqual(annotated, {
			type: "object",
			description: "Empty payload",
			properties: {},
			additionalProperties: false,
		});

		for (const schema of [plain, annotated]) {
			assert.equal(checkValue(schema, {}), undefined);
			for (const bad of [42, "str", null, [], true, { extra: 1 }]) {
				assert.notEqual(checkValue(schema, bad), undefined, `expected ${JSON.stringify(bad)} to be rejected`);
			}
		}
	});

	it("collapses Schema.Number non-JSON union to { type: 'number' } and enforces finite numbers", () => {
		const numPi = assertContractFingerprint("number-plain", Schema.Number);
		const finitePi = assertContractFingerprint("number-finite", Schema.Number.pipe(Schema.check(Schema.isFinite())));
		const intPi = assertContractFingerprint("number-int", Schema.Int);

		assert.deepEqual(numPi, { type: "number" });
		assert.deepEqual(finitePi, { type: "number" });
		assert.equal(checkValue(numPi, 0), undefined);
		assert.equal(checkValue(numPi, 3.14), undefined);
		for (const bad of ["NaN", "Infinity", "-Infinity", "123", null]) {
			assert.notEqual(checkValue(numPi, bad), undefined, `expected ${JSON.stringify(bad)} to be rejected`);
		}
		assert.equal(checkValue(intPi, 42), undefined);
		assert.notEqual(checkValue(intPi, 42.5), undefined);
	});

	it("maps Schema.Never to unsatisfiable object schema { allOf: [false] } (WeakMap-safe for checkValue)", () => {
		const neverPi = assertContractFingerprint("never-plain", Schema.Never);
		assert.deepEqual(neverPi, { allOf: [false] });
		for (const bad of [undefined, null, 0, "", {}, []]) {
			assert.notEqual(checkValue(neverPi, bad), undefined);
		}

		const structWithOptionalNever = assertContractFingerprint(
			"struct-optional-never",
			Schema.Struct({ id: Schema.String, impossible: Schema.optional(Schema.Never) }),
		);
		assert.equal(checkValue(structWithOptionalNever, { id: "ok" }), undefined);
		assert.notEqual(checkValue(structWithOptionalNever, { id: "ok", impossible: 1 }), undefined);
	});

	it("supports Tuple and TupleWithRest with exact length and element checks", () => {
		const tuplePi = assertContractFingerprint("tuple-pair", Schema.Tuple([Schema.String, Schema.Int]));
		assert.equal(checkValue(tuplePi, ["a", 1]), undefined);
		assert.notEqual(checkValue(tuplePi, ["a"]), undefined);
		assert.notEqual(checkValue(tuplePi, ["a", 1, true]), undefined);
		assert.notEqual(checkValue(tuplePi, ["a", 1.5]), undefined);

		const restPi = assertContractFingerprint(
			"tuple-rest",
			Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Number]),
		);
		assert.equal(checkValue(restPi, ["a"]), undefined);
		assert.equal(checkValue(restPi, ["a", 1, 2.5]), undefined);
		assert.notEqual(checkValue(restPi, []), undefined);
		assert.notEqual(checkValue(restPi, ["a", "NaN"]), undefined);
	});

	it("compiles open Record and pattern-keyed TemplateLiteral Record schemas in closed method args", () => {
		const openRec = assertContractFingerprint("record-open", Schema.Record(Schema.String, Schema.Int));
		assert.equal(checkValue(openRec, {}), undefined);
		assert.equal(checkValue(openRec, { a: 1, b: 2 }), undefined);
		assert.notEqual(checkValue(openRec, { a: "bad" }), undefined);

		const tplRec = assertContractFingerprint(
			"record-template",
			Schema.Record(Schema.TemplateLiteral(["k_", Schema.String]), Schema.Int),
		);
		assert.equal(checkValue(tplRec, { k_a: 1 }), undefined);
		assert.notEqual(checkValue(tplRec, { bad: 1 }), undefined);
		assert.notEqual(checkValue(tplRec, { k_a: "x" }), undefined);
	});

	it("compiles StructWithRest (open and pattern-keyed) cleanly without rejecting extra rest keys", () => {
		const openRest = assertContractFingerprint(
			"struct-rest-open",
			Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [Schema.Record(Schema.String, Schema.Int)]),
		);
		assert.equal(checkValue(openRest, { id: "abc" }), undefined);
		assert.equal(checkValue(openRest, { id: "abc", extra: 7 }), undefined);
		assert.notEqual(checkValue(openRest, { id: 123, extra: 7 }), undefined);
		assert.notEqual(checkValue(openRest, { id: "abc", extra: "bad" }), undefined);

		const patternRest = assertContractFingerprint(
			"struct-rest-pattern",
			Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
				Schema.Record(Schema.TemplateLiteral(["x_", Schema.String]), Schema.Int),
			]),
		);
		assert.equal(checkValue(patternRest, { id: "abc", x_1: 5 }), undefined);
		assert.notEqual(checkValue(patternRest, { id: "abc", bad: 5 }), undefined);
		assert.notEqual(checkValue(patternRest, { id: "abc", x_1: "nope" }), undefined);
	});

	it("strips unsupported Draft-2020-12 content* annotations cleanly", () => {
		const contentPi = assertContractFingerprint(
			"annotated-content",
			Schema.String.annotate({
				title: "Payload",
				contentMediaType: "application/json",
				contentEncoding: "utf-8",
			}),
		);
		assert.equal("contentMediaType" in (contentPi as Record<string, unknown>), false);
		assert.equal("contentEncoding" in (contentPi as Record<string, unknown>), false);
		assert.equal((contentPi as Record<string, unknown>).title, "Payload");
		assert.equal(checkValue(contentPi, "hello"), undefined);
	});

	it("compiles recursive Schema.suspend trees via $defs/$ref", () => {
		interface TreeNode {
			readonly name: string;
			readonly children: ReadonlyArray<TreeNode>;
		}
		const TreeNodeSchema: Schema.Codec<TreeNode> = Schema.Struct({
			name: Schema.String,
			children: Schema.Array(Schema.suspend(() => TreeNodeSchema)),
		});
		const treePi = assertContractFingerprint("recursive-tree", TreeNodeSchema);
		assert.equal(checkValue(treePi, { name: "root", children: [{ name: "leaf", children: [] }] }), undefined);
		assert.notEqual(checkValue(treePi, { name: "root", children: [{ name: 42, children: [] }] }), undefined);
	});

	it("round-trips every canonical Pi*Schema wrapper losslessly through toPiSchema(fromPiSchema(...))", () => {
		const pairs: ReadonlyArray<readonly [string, PiSchema, Schema.Top]> = [
			["WorkspaceId", WorkspaceId, PiWorkspaceIdSchema],
			["ThingId", ThingId, PiThingIdSchema],
			["ThingOrWorkspaceId", ThingOrWorkspaceId, PiThingOrWorkspaceIdSchema],
			["PersonId", PersonId, PiPersonIdSchema],
			["GroupId", GroupId, PiGroupIdSchema],
			["SessionId", SessionId, PiSessionIdSchema],
			["KindName", KindName, PiKindNameSchema],
			["ViewId", ViewId, PiViewIdSchema],
			["EpochMs", EpochMs, PiEpochMsSchema],
			["KeptFrom", KeptFrom, PiKeptFromSchema],
		];

		for (const [name, origin, effectSchema] of pairs) {
			const roundTripped = toPiSchema(effectSchema);
			assert.deepEqual(roundTripped, origin, `${name} round-trip mismatch`);
			const reWrapped = toPiSchema(fromPiSchema(origin, { identifier: `${name}Copy` }));
			assert.deepEqual(reWrapped, origin, `${name} fresh fromPiSchema round-trip mismatch`);
			assertContractFingerprint(`rt-${name.toLowerCase()}`, effectSchema);
		}
	});

	it("locks persisted thingValue JSON schemas against silent wire drift without a version bump", () => {
		// Changing either compiled JSON schema below breaks existing SQLite `thingValue` rows
		// unless `version` is bumped (or greenfield DBs are reset). Update deliberately.
		assert.deepEqual(toPiSchema(StoredDomainSnapshotSchema), {
			type: "object",
			properties: {
				storeVersion: {
					type: "integer",
					minimum: -9007199254740991,
					maximum: 9007199254740991,
				},
				version: {
					type: "integer",
					minimum: -9007199254740991,
					maximum: 9007199254740991,
				},
				state: {},
				views: {
					type: "object",
					patternProperties: {
						"^.*$": {},
					},
				},
			},
			required: ["storeVersion", "version", "state", "views"],
			additionalProperties: false,
		});

		assert.deepEqual(toPiSchema(InspectorConfigSchema), {
			type: "object",
			properties: {
				recordingEnabled: { type: "boolean" },
				streamingEnabled: { type: "boolean" },
				dispatchAllowed: { type: "boolean" },
			},
			required: ["recordingEnabled", "streamingEnabled", "dispatchAllowed"],
			additionalProperties: false,
		});
	});
});
