import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	bool,
	checkValue,
	invalid,
	method,
	num,
	PluginError,
	schemaFingerprint,
	str,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import {
	ChordInvalidParamsError,
	ChordRefusedError,
	ChordUnavailableError,
	classifyChordError,
	formatChordErrorMessage,
	isChordFailedError,
	isChordInvalidParamsError,
	isChordRefusedError,
	isChordUnavailableError,
	renderChordError,
} from "../src/errors.ts";
import { contractReadSnapshotSchema, fromPiSchema, piSchemaStruct, toPiSchema } from "../src/schema.ts";

describe("schema bridge", () => {
	it("validates values with fromPiSchema and piSchemaStruct", () => {
		const DocSchema = piSchemaStruct({
			title: str(),
			count: num(),
			enabled: bool(),
		});
		const decode = Schema.decodeUnknownSync(DocSchema);
		const parsed = decode({ title: "Hello", count: 3, enabled: true });
		assert.deepEqual(parsed, { title: "Hello", count: 3, enabled: true });
		assert.throws(() => decode({ title: "Hello", count: "bad", enabled: true }));

		const branded = fromPiSchema(str(), { identifier: "CustomId" });
		assert.equal(Schema.decodeUnknownSync(branded)("abc"), "abc");
		assert.throws(() => Schema.decodeUnknownSync(branded)(123));
	});

	it("builds closed tick structs and open tick records in contractReadSnapshotSchema", () => {
		const closed = contractReadSnapshotSchema({ title: str() }, ["read", "edit"] as const);
		const decodeClosed = Schema.decodeUnknownSync(closed);
		assert.deepEqual(decodeClosed({ data: { title: "ok" }, can: { read: true, edit: false } }), {
			data: { title: "ok" },
			can: { read: true, edit: false },
		});
		assert.throws(() => decodeClosed({ data: { title: "ok" }, can: { read: true } }));

		const open = contractReadSnapshotSchema(Schema.Struct({ title: Schema.String }));
		const decodeOpen = Schema.decodeUnknownSync(open);
		assert.deepEqual(decodeOpen({ data: { title: "ok" }, can: { custom: true } }), {
			data: { title: "ok" },
			can: { custom: true },
		});
	});

	it("compiles effect/Schema to Chord-normalized pi-schema via toPiSchema", () => {
		const Complex = Schema.Struct({
			draft: Schema.Union([
				Schema.TaggedStruct("Synced", {}),
				Schema.TaggedStruct("Editing", {
					title: Schema.String,
					count: Schema.Int,
				}),
			]),
			tags: Schema.Array(Schema.Literals(["a", "b"])),
			meta: Schema.Record(Schema.String, Schema.String),
			note: Schema.NullOr(Schema.String),
		});
		const piSchema = toPiSchema(Complex);
		assert.ok(schemaFingerprint(piSchema, "Complex").length > 0);
		assert.ok(method(piSchema, piSchema));

		const openRecord = toPiSchema(Schema.Record(Schema.String, Schema.Unknown));
		assert.ok(schemaFingerprint(openRecord, "OpenRecord").length > 0);
		assert.ok(method(openRecord, openRecord));
		assert.equal(
			checkValue(piSchema, {
				draft: { _tag: "Editing", title: "ok", count: 2 },
				tags: ["a"],
				meta: { k: "v" },
				note: null,
			}),
			undefined,
		);
		assert.notEqual(
			checkValue(piSchema, {
				draft: { _tag: "Editing", title: "ok", count: 2.5 },
				tags: ["z"],
				meta: { k: "v" },
				note: null,
			}),
			undefined,
		);
	});
});

describe("error bridge", () => {
	it("classifies Chord and Plugin errors for query vs command paths", () => {
		const unavail = classifyChordError(
			{ code: "forbidden", reason: "denied", message: "No access" },
			{ contract: "Doc" },
		);
		assert.equal(isChordUnavailableError(unavail), true);
		assert.equal(unavail instanceof ChordUnavailableError, true);

		const invalidParams = classifyChordError(invalid("params", "Bad id"), { contract: "Doc" });
		assert.equal(isChordInvalidParamsError(invalidParams), true);
		assert.equal(invalidParams instanceof ChordInvalidParamsError, true);

		const refused = classifyChordError(invalid("member", "Denied op"), { contract: "Doc", forCommand: true });
		assert.equal(isChordRefusedError(refused), true);
		assert.equal(refused instanceof ChordRefusedError, true);

		const queryInvalid = classifyChordError(invalid("member", "Bad member"), { contract: "Doc" });
		assert.equal(isChordFailedError(queryInvalid), true);
		if (isChordFailedError(queryInvalid)) {
			assert.equal(queryInvalid.retryable, false);
		}

		const pluginErr = classifyChordError(new PluginError("rate_limited", "Slow down"), {
			contract: "Doc",
			forCommand: true,
		});
		assert.equal(isChordRefusedError(pluginErr), true);

		const transient = classifyChordError({ code: "unavailable", reason: "network", message: "Offline" });
		assert.equal(isChordFailedError(transient), true);
		if (isChordFailedError(transient)) {
			assert.equal(transient.retryable, true);
		}
	});

	it("formats error messages safely without throwing on hostile objects", () => {
		const nullProto = Object.create(null);
		assert.equal(typeof formatChordErrorMessage(nullProto), "string");

		const throwing = {
			get message() {
				throw new Error("boom");
			},
			toString() {
				throw new Error("boom2");
			},
		};
		assert.equal(formatChordErrorMessage(throwing), "Something went wrong.");
		assert.equal(formatChordErrorMessage("Custom message"), "Custom message");
		assert.equal(formatChordErrorMessage(new Error("Oops")), "Oops");
	});

	it("preserves human fallback message and localized MessageData envelope on Chord errors", () => {
		const localized = { namespace: "igouss.test", key: "errDispatchDisabled", params: [] };
		const err = invalid("args", "Dispatch is disabled.", { message: localized });
		assert.equal(formatChordErrorMessage(err), "Dispatch is disabled.");

		const classified = classifyChordError(err, { contract: "Inspector", forCommand: true });
		assert.equal(classified.message, "Dispatch is disabled.");
		assert.deepEqual(classified.i18n, localized);

		// Fallback to human message when i18n renders raw key
		assert.equal(renderChordError(classified, { render: (data) => data.key }), "Dispatch is disabled.");
		// Uses translated string when catalog resolves it
		assert.equal(renderChordError(classified, { render: () => "L'envoi est désactivé." }), "L'envoi est désactivé.");
	});
});
