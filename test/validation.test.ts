// Unit tests proving every Round 8 boundary, configuration, schema, and wire validator
// rejects invalid inputs cleanly with actionable diagnostics.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { editor, type JsonValue, plugin as makePlugin, viewer } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { SmokeDocAggregate, SmokeDocConfigured, SmokeDocOverview } from "../examples/smoke-consumer/domain.ts";
import { createInspectorBackend } from "../plugins/effect-ui-devtools/inspector-backend.ts";
import { asWireEntry, queryListEntries, selectPath } from "../plugins/effect-ui-devtools/inspector-queries.ts";
import { validateHydratedHoldSource } from "../src/chord/follow-probe.ts";
import { Aggregate, Command, defineDomainThing, Event, Rejection, View } from "../src/domain/index.ts";
import { createHostTier } from "../src/platform.ts";
import { fromPiSchema, toPiSchema } from "../src/schema.ts";
import { makeTestPiChord, makeTestPiHost } from "../src/testing/index.ts";

const testPlugin = makePlugin("acme.validation");
const baseTicks = {
	read: { label: { namespace: "acme.validation", key: "r", params: [] }, atLeast: viewer },
	edit: { label: { namespace: "acme.validation", key: "e", params: [] }, atLeast: editor },
};

describe("Boundary Validation — defineDomainThing upfront config & collision guards", () => {
	it("rejects invalid name, version, storeVersion, idField, ticks, and Machine placeAtLeast", () => {
		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "Bad_Name",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
				}),
			/kebab-case/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-ver",
					version: 0,
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
				}),
			/version must be a positive safe integer/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-store-ver",
					storeVersion: 1.5,
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
				}),
			/storeVersion must be a positive safe integer/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "wrong-id-field",
					aggregate: SmokeDocAggregate,
					idField: "missingId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
				}),
			/missing declared idField "missingId"/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-read-tick",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					readTick: "nope" as "read",
				}),
			/unknown tick "nope" for readTick/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-cmd-tick-key",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					commandTicks: { NoSuchCommand: "edit" } as never,
				}),
			/commandTicks references unknown command "NoSuchCommand"/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-view-tick-key",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					viewTicks: { nope: "read" } as never,
				}),
			/viewTicks references unknown view "nope"/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-event-tick",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					events: { changed: { schema: SmokeDocConfigured, tick: "nope" as "read" } },
				}),
			/unknown tick "nope" for event "changed"/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-text-name",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					texts: { Bad_Text: {} },
				}),
			/text short name "Bad_Text" must be non-empty kebab-case/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-text-max",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					texts: { body: { maxLength: 0 } },
				}),
			/maxLength must be a positive safe integer/,
		);

		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "bad-machine",
					aggregate: SmokeDocAggregate,
					idField: "docId",
					views: { doc: SmokeDocOverview },
					ticks: baseTicks,
					implements: { name: "pi.machines.machine" } as never,
					placeAtLeast: viewer,
				}),
			/must not set placeAtLeast/,
		);
	});

	it("detects missing decide handlers, Chord member collisions, and derived worker tool verb collisions", () => {
		const ItemId = Schema.String.pipe(Schema.brand("ValItemId"));
		class ItemState extends Schema.Class<ItemState>("ItemState")({ count: Schema.Int }) {}
		class ItemEv extends Event("ValItemEv", { count: Schema.Int }) {}
		class ItemRej extends Rejection("ValItemRej", {}) {}
		class GetFoo extends Command("GetFoo", {
			input: { itemId: ItemId },
			events: [ItemEv],
			rejects: [ItemRej],
		}) {}
		class CollideAgg extends Aggregate("ValCollide", {
			id: ItemId,
			state: ItemState,
			initial: new ItemState({ count: 0 }),
			commands: [GetFoo],
			keyOf: (cmd) => cmd.itemId,
			decide: {
				GetFoo: () => [new ItemEv({ count: 1 })],
			},
			evolve: {
				ValItemEv: (_s, ev) => new ItemState({ count: ev.count }),
			},
		}) {}
		class FooView extends View("ValFooView", {
			from: [CollideAgg],
			key: CollideAgg,
			state: ItemState,
			initial: new ItemState({ count: 0 }),
			evolve: {
				ValItemEv: (_v, ev) => new ItemState({ count: ev.count }),
			},
		}) {}

		// View "foo" -> "get-foo" collides with Command "GetFoo" -> "get-foo".
		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "verb-collision",
					aggregate: CollideAgg,
					idField: "itemId",
					views: { foo: FooView },
					ticks: baseTicks,
				}),
			/derived tool verb "get-foo" collides/,
		);

		// Member collision between view "getFoo" and command method "getFoo".
		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "member-collision",
					aggregate: CollideAgg,
					idField: "itemId",
					views: { getFoo: FooView },
					ticks: baseTicks,
				}),
			/Chord member "getFoo" from commands collides with views/,
		);

		// Missing decide handler caught upfront.
		const BrokenAgg = Aggregate("ValBroken", {
			id: ItemId,
			state: ItemState,
			initial: new ItemState({ count: 0 }),
			commands: [GetFoo],
			keyOf: (cmd) => cmd.itemId,
			decide: {} as never,
			evolve: {
				ValItemEv: (_s, ev) => new ItemState({ count: ev.count }),
			},
		});
		assert.throws(
			() =>
				defineDomainThing(testPlugin, {
					name: "missing-decide",
					aggregate: BrokenAgg,
					idField: "itemId",
					views: { overview: FooView },
					ticks: baseTicks,
				}),
			/missing a decide handler for command "GetFoo"/,
		);
	});
});

describe("Boundary Validation — HydratedHoldSource, Schema Guards & DevTools Wire Frames", () => {
	it("rejects boolean can maps on both live PiChord and mock TestPiChord pinHydrated", () => {
		assert.throws(() => validateHydratedHoldSource(null, "pinHydrated"), TypeError);
		assert.throws(
			() => validateHydratedHoldSource({ data: {}, can: { read: true } }, "pinHydrated"),
			/capability object/,
		);

		const dummyKind = testPlugin.thing("pin-item", {
			version: 1,
			input: {},
			state: { a: { type: "string" } },
			methods: {},
			ticks: {
				read: { label: { namespace: "acme.validation", key: "r", params: [] }, atLeast: viewer, gives: ["a"] },
			},
		});
		const params = { workspace: "ws-1" as never, thing: "t-1" as never };

		const host = makeTestPiHost();
		const tier = createHostTier(host.host as never);
		const mockChord = makeTestPiChord();
		try {
			assert.throws(
				() =>
					tier.chord.pinHydrated(dummyKind.contract, params, { data: { a: "x" }, can: { read: true } as never }),
				/Pass props\.held/,
			);
			const validPin = tier.chord.pinHydrated(dummyKind.contract, params, { data: { a: "x" }, can: { read: {} } });
			assert.throws(() => validPin.update({ data: { a: "y" }, can: { read: true } as never }), /Pass props\.held/);
			validPin.unpin();

			assert.throws(
				() =>
					mockChord.service.pinHydrated(dummyKind.contract, params, {
						data: { a: "x" },
						can: { read: true } as never,
					}),
				/Pass props\.held/,
			);
		} finally {
			tier.dispose();
		}
	});

	it("guards toPiSchema and fromPiSchema against swapped schema representations", () => {
		assert.throws(() => toPiSchema({ type: "string" } as never), TypeError);
		assert.throws(() => fromPiSchema(Schema.String as never), TypeError);
		assert.throws(() => fromPiSchema(null as never), TypeError);
	});

	it("strictly validates DevTools WireEntry frames, JSON path traversal, and limit bounds", () => {
		assert.equal(asWireEntry({ _tag: "Hello", seq: 0, session: "s1", instance: 0 } as JsonValue), undefined);
		assert.equal(asWireEntry({ _tag: "Bogus", seq: 1, session: "s1", instance: 1 } as JsonValue), undefined);
		assert.equal(
			asWireEntry({ _tag: "Update", seq: -1, session: "s1", instance: 1, path: "/" } as JsonValue),
			undefined,
		);
		assert.equal(
			asWireEntry({ _tag: "Update", seq: 1.5, session: "s1", instance: 1, path: "/" } as JsonValue),
			undefined,
		);
		assert.equal(
			asWireEntry({ _tag: "Update", seq: 1, session: "", instance: 1, path: "/" } as JsonValue),
			undefined,
		);
		assert.equal(asWireEntry({ _tag: "Update", seq: 1, session: "s1", instance: 1 } as JsonValue), undefined);
		assert.equal(
			asWireEntry({ _tag: "Update", seq: 1, session: "s1", instance: 1, path: "/", at: Number.NaN } as JsonValue),
			undefined,
		);
		assert.equal(asWireEntry({ _tag: "PropsChanged", seq: 1, session: "s1", instance: -2 } as JsonValue), undefined);

		assert.throws(() => selectPath({ a: 1 }, ["__proto__"]), /Forbidden path segment/);
		assert.throws(() => selectPath({ a: 1 }, ["constructor"]), /Forbidden path segment/);
		assert.throws(() => selectPath({ a: 1 }, ["prototype"]), /Forbidden path segment/);
		assert.throws(() => selectPath([1, 2], [0.5]), /No value at path segment/);
		assert.throws(() => selectPath([1, 2], [-1]), /No value at path segment/);

		const backend = createInspectorBackend();
		try {
			const res = backend.ingestWireBatch({
				session: "s1",
				app: "test",
				batch: [
					{ _tag: "UnknownTag", seq: 1, session: "s1", instance: 1 } as JsonValue,
					{ _tag: "Update", seq: -5, session: "s1", instance: 1, path: "/" } as JsonValue,
					{ _tag: "Update", seq: 1, session: "s1", instance: 1 } as JsonValue,
					{
						_tag: "Mounted",
						seq: 1,
						session: "s1",
						instance: 1,
						path: "/root",
						component: { name: "Demo" },
						props: {},
						model: { n: 0 },
						commands: [],
					} as JsonValue,
				],
			});
			assert.equal(res.acceptedCount, 1);
			assert.equal(res.lastIngestedSeq, 1);
			const session = backend.inspector.sessions()[0]!;
			assert.throws(() => queryListEntries(session, { limit: 0 }), /positive integer/);
			assert.throws(() => queryListEntries(session, { limit: -1 }), /positive integer/);
			assert.throws(() => queryListEntries(session, { limit: 2.5 }), /positive integer/);
		} finally {
			backend.dispose();
		}
	});
});
