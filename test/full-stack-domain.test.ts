import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plugin } from "@earendil-works/pi-roam/v1";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import {
	ConfigureSmokeDoc,
	NotesTooLong,
	SmokeDocAggregate,
	SmokeDocConfigured,
	SmokeDocId,
	SmokeDocToggled,
	TitleEmpty,
	ToggleSmokeDoc,
} from "../examples/smoke-consumer/domain.ts";
import { executeDomainCommand, foldDomainEvents, tryExecuteDomainCommandSync } from "../src/domain/execute.ts";
import { Aggregate, Command, Event, View } from "../src/domain/index.ts";
import { defineDomainThing } from "../src/domain/thing.ts";
import { makeDomainTestHarness, makeDomainWebTestLayer } from "../src/testing/index.ts";
import { domainThingToolVerbs } from "../src/worker/index.ts";

describe("full-stack @alchemy.run/domain -> Pi Roam compiler", () => {
	it("auto-derives strictly kebab-case worker tool verbs from Views and Commands", () => {
		const verbs = domainThingToolVerbs(SmokeDoc);
		assert.deepEqual(verbs, ["get-doc", "configure-smoke-doc", "toggle-smoke-doc"]);
		for (const verb of verbs) {
			assert.match(verb, /^[a-z0-9]+(-[a-z0-9]+)*$/);
		}
	});

	it("compiles aggregate commands, rejections, and views into Chord contract members", () => {
		assert.equal(SmokeDoc.name, "smoke-doc");
		assert.deepEqual(Object.keys(SmokeDoc.views), ["doc"]);
		assert.deepEqual(Object.keys(SmokeDoc.commands), ["ConfigureSmokeDoc", "ToggleSmokeDoc"]);
		assert.equal(SmokeDoc.commands.ConfigureSmokeDoc?.methodName, "configureSmokeDoc");
		assert.equal(SmokeDoc.commands.ToggleSmokeDoc?.methodName, "toggleSmokeDoc");
		assert.ok(SmokeDoc.contract.fingerprint.length > 0);
	});

	it("executes real decide, invariants, evolve, reply, and View.evolve with typed rejections", async () => {
		const docId = SmokeDocId.make("doc-1");
		const initial = await Effect.runPromise(
			foldDomainEvents(
				SmokeDoc,
				SmokeDoc.makeEmptyRecord(),
				docId,
				[new SmokeDocConfigured({ title: "Alpha", notes: "Initial notes" })],
				"seed-1",
			),
		);
		assert.deepEqual(initial.views.doc, { title: "Alpha", enabled: true, notes: "Initial notes" });

		// Valid command updates aggregate AND view + produces typed reply.
		const valid = await Effect.runPromise(
			executeDomainCommand(
				SmokeDoc,
				initial,
				docId,
				"ConfigureSmokeDoc",
				{ title: "Beta", notes: "Updated" },
				{ thing: docId as never, workspace: "ws-1" as never, caller: {}, granted: ["read", "edit"] },
			),
		);
		assert.deepEqual(valid.outcome, { _tag: "Accepted", version: 2, reply: { updatedVersion: 1 } });
		assert.deepEqual(valid.nextRecord.views.doc, { title: "Beta", enabled: true, notes: "Updated" });

		// Empty title returns typed `TitleEmpty` rejection without mutating state!
		const emptyTitle = await Effect.runPromise(
			executeDomainCommand(
				SmokeDoc,
				valid.nextRecord,
				docId,
				"ConfigureSmokeDoc",
				{ title: "   ", notes: "Still here" },
				{ thing: docId as never, workspace: "ws-1" as never, caller: {}, granted: ["read", "edit"] },
			),
		);
		assert.equal(emptyTitle.outcome._tag, "Rejected");
		if (emptyTitle.outcome._tag === "Rejected") {
			assert.ok(emptyTitle.outcome.rejection instanceof TitleEmpty);
		}
		assert.deepEqual(emptyTitle.nextRecord.views.doc, { title: "Beta", enabled: true, notes: "Updated" });

		// Notes too long returns typed `NotesTooLong` rejection with exact counts!
		const tooLong = await Effect.runPromise(
			executeDomainCommand(
				SmokeDoc,
				valid.nextRecord,
				docId,
				"ConfigureSmokeDoc",
				{ title: "Beta", notes: "x".repeat(501) },
				{ thing: docId as never, workspace: "ws-1" as never, caller: {}, granted: ["read", "edit"] },
			),
		);
		assert.equal(tooLong.outcome._tag, "Rejected");
		if (tooLong.outcome._tag === "Rejected") {
			assert.ok(tooLong.outcome.rejection instanceof NotesTooLong);
			assert.equal((tooLong.outcome.rejection as NotesTooLong).actualLength, 501);
		}

		// ToggleSmokeDoc flips `enabled` cleanly.
		const toggled = await Effect.runPromise(
			executeDomainCommand(
				SmokeDoc,
				valid.nextRecord,
				docId,
				"ToggleSmokeDoc",
				{ enabled: false },
				{ thing: docId as never, workspace: "ws-1" as never, caller: {}, granted: ["read", "edit"] },
			),
		);
		assert.deepEqual(toggled.outcome, { _tag: "Accepted", version: 3, reply: { enabled: false } });
		assert.deepEqual(toggled.nextRecord.views.doc, { title: "Beta", enabled: false, notes: "Updated" });
		void SmokeDocAggregate;
		void ConfigureSmokeDoc;
		void ToggleSmokeDoc;
		void SmokeDocToggled;
	});

	it("runs zero-mock makeDomainTestHarness with live event recording and rejections", async () => {
		const harness = makeDomainTestHarness(SmokeDoc, {
			thingId: "doc-live",
			initialEvents: [new SmokeDocConfigured({ title: "Start", notes: "Hello" })],
		});

		const rejected = await Effect.runPromise(
			harness.invokeCommand("doc-live", "ConfigureSmokeDoc", { title: "", notes: "Nope" }),
		);
		assert.equal(rejected.outcome._tag, "Rejected");
		assert.equal(harness.getEvents().length, 0);

		const accepted = await Effect.runPromise(
			harness.invokeCommand("doc-live", "ConfigureSmokeDoc", { title: "Finish", notes: "World" }),
		);
		assert.equal(accepted.outcome._tag, "Accepted");
		assert.equal(harness.getEvents().length, 1);
		assert.deepEqual(harness.getRecord("doc-live").views.doc, {
			title: "Finish",
			enabled: true,
			notes: "World",
		});
	});

	it("runs end-to-end makeDomainWebTestLayer driving real Command rejections and live Query stream updates", async () => {
		const { harness, webClient, layer } = makeDomainWebTestLayer(SmokeDoc, {
			workspace: "ws-e2e",
			thingId: "doc-e2e",
			initialEvents: [new SmokeDocConfigured({ title: "Initial", notes: "Ready" })],
		});

		const snapshots: Array<{
			readonly data: { readonly title: string; readonly enabled: boolean; readonly notes: string };
			readonly can: Readonly<Record<string, boolean>>;
		}> = [];

		await Effect.runPromise(
			Effect.gen(function* () {
				const watchSvc = yield* webClient.queries.doc;
				const execConfigure = yield* webClient.commands.ConfigureSmokeDoc;
				const firstLoaded = yield* Deferred.make<void>();

				const fiber = yield* watchSvc({ workspace: "ws-e2e", thing: "doc-e2e" }).pipe(
					Stream.take(2),
					Stream.tap((snap) =>
						Effect.gen(function* () {
							snapshots.push(snap);
							if (snapshots.length === 1) {
								yield* Deferred.succeed(firstLoaded, undefined);
							}
						}),
					),
					Stream.runDrain,
					Effect.forkChild,
				);

				yield* Deferred.await(firstLoaded);
				assert.deepEqual(snapshots[0]?.data, { title: "Initial", enabled: true, notes: "Ready" });

				// Empty title triggers typed DomainRejected from real SmokeDocAggregate.decide
				const rejectedExit = yield* execConfigure({
					workspace: "ws-e2e",
					thing: "doc-e2e",
					title: "   ",
					notes: "Should fail",
				}).pipe(Effect.exit);
				assert.equal(Exit.isFailure(rejectedExit), true);
				assert.equal(harness.getEvents().length, 0);

				// Valid command commits event and pushes updated View snapshot over the live Query stream
				const accepted = yield* execConfigure({
					workspace: "ws-e2e",
					thing: "doc-e2e",
					title: "Updated",
					notes: "Live!",
				});
				assert.equal(accepted.version, 2);

				yield* Fiber.join(fiber);
				assert.deepEqual(snapshots[1]?.data, { title: "Updated", enabled: true, notes: "Live!" });
				assert.equal(harness.getEvents().length, 1);
			}).pipe(Effect.provide(layer), Effect.scoped) as Effect.Effect<void, unknown>,
		);
	});

	it("enforces transitions, deterministic Clock, View.evolve 3-arg HandlerContext, and sync fast-path", async () => {
		const testPlugin = plugin("igouss.test-domain");
		class ItemStamped extends Event("ItemStamped", { atMillis: Schema.Number }) {}
		class SetCount extends Command("SetCount", {
			input: { itemId: Schema.String, count: Schema.Int },
			events: [ItemStamped],
		}) {}
		class StampEffect extends Command("StampEffect", {
			input: { itemId: Schema.String },
			events: [ItemStamped],
		}) {}
		class ItemAgg extends Aggregate("ItemAgg", {
			id: Schema.String,
			state: Schema.Struct({ count: Schema.Int, lastAt: Schema.Number }),
			initial: { count: 0, lastAt: 0 },
			commands: [SetCount, StampEffect],
			keyOf: (cmd) => cmd.itemId,
			transitions: {
				NoJumpOverTen: ({ before, after, command }) =>
					command._tag !== "SetCount" || after.count - before.count <= 10,
			},
			decide: {
				SetCount: (_state, cmd) => [new ItemStamped({ atMillis: cmd.count })],
				StampEffect: () =>
					Effect.gen(function* () {
						const now = yield* DateTime.now;
						return [new ItemStamped({ atMillis: DateTime.toEpochMillis(now) })];
					}),
			},
			evolve: {
				ItemStamped: (_state, event) => ({ count: event.atMillis, lastAt: event.atMillis }),
			},
		}) {}
		let sawEnvelopeAt: number | undefined;
		class ItemView extends View("ItemView", {
			from: [ItemAgg],
			key: ItemAgg,
			state: Schema.Struct({ lastAt: Schema.Number }),
			initial: { lastAt: 0 },
			evolve: {
				ItemStamped: (_v, event, ctx) => {
					sawEnvelopeAt = DateTime.toEpochMillis(ctx.envelope.at);
					return { lastAt: event.atMillis };
				},
			},
		}) {}

		const ItemThing = defineDomainThing(testPlugin, {
			name: "item",
			aggregate: ItemAgg,
			idField: "itemId",
			views: { item: ItemView },
			ticks: {
				read: { label: { namespace: "igouss.test-domain", key: "r", params: [] } },
				edit: { label: { namespace: "igouss.test-domain", key: "e", params: [] } },
			},
		});

		const fixedNow = DateTime.makeUnsafe(1_700_000_000_000);
		// Sync fast path succeeds on pure decide + transition
		const syncRes = tryExecuteDomainCommandSync(
			ItemThing,
			ItemThing.makeEmptyRecord(),
			"i-1",
			"SetCount",
			{ count: 5 },
			{ now: fixedNow },
		);
		assert.equal(syncRes._tag, "Sync");
		assert.equal(sawEnvelopeAt, 1_700_000_000_000);

		// Transition violation throws DomainInvariantViolation
		assert.throws(() =>
			tryExecuteDomainCommandSync(
				ItemThing,
				ItemThing.makeEmptyRecord(),
				"i-1",
				"SetCount",
				{ count: 50 },
				{ now: fixedNow },
			),
		);

		// Effectful decide returns Async from sync fast-path and uses deterministic Clock in executeDomainCommand
		const asyncRes = tryExecuteDomainCommandSync(
			ItemThing,
			ItemThing.makeEmptyRecord(),
			"i-1",
			"StampEffect",
			{},
			{ now: fixedNow },
		);
		assert.equal(asyncRes._tag, "Async");
		const executed = await Effect.runPromise(
			executeDomainCommand(
				ItemThing,
				ItemThing.makeEmptyRecord(),
				"i-1",
				"StampEffect",
				{},
				{ thing: "i-1" as never, workspace: "ws-1" as never, caller: {}, granted: ["read", "edit"] },
				{ now: fixedNow },
			),
		);
		assert.deepEqual(executed.nextRecord.state, { count: 1_700_000_000_000, lastAt: 1_700_000_000_000 });
	});
});
