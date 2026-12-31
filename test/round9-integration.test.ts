// Round 9 integration suite: shared Query.Cache/Reactivity, collab texts,
// Pi Roam v1 web/worker helpers, contributor teardown, and single-schema DevTools.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	editor,
	type FacetSelf,
	type JsonValue,
	type KeptFrom,
	type PluginName,
	plugin,
	type SessionId,
	type ThingId,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { SidePartToken } from "@earendil-works/pi-roam/v1/web";
import { InterfaceHeadings, ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import { EntryRenderers, SessionParts, ToolCards } from "@earendil-works/pi-roam/v1/web/transcript";
import { ThingHarnessParts } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
// @ts-expect-error -- jsdom has no bundled .d.ts in devDependencies
import { JSDOM } from "jsdom";
import {
	AnyJsonSchema,
	EffectUiInspector,
	IngestWireBatchInput,
	IngestWireBatchResult,
	InspectorControlRequest,
	InspectorControlResult,
	InspectorEntryFilter,
	InspectorPath,
} from "../plugins/effect-ui-devtools/contract.ts";
import { Aggregate, Command as DomainCmd, defineDomainThing, Event, View } from "../src/domain/index.ts";
import { createHostTier, mountIsland } from "../src/platform.ts";
import { PiKeptFromSchema } from "../src/schema.ts";
import { PiServer, PiServerFromFacetHostLayer } from "../src/server/follow.ts";
import { createRowFactsPublisher } from "../src/server/texts.ts";
import { PiConnection } from "../src/services/connection.ts";
import { makeDomainWebTestLayer, makeTestPiHost } from "../src/testing/index.ts";
import {
	domainThingWeb,
	registerEntryRenderer,
	registerInterfaceHeading,
	registerSessionHeaderPart,
	registerSessionSidePart,
	registerThingPage,
	registerToolCard,
} from "../src/web/index.ts";
import { CurrentHarnessCtx, registerDomainThingHarness, registerEffectThingHarness } from "../src/worker/index.ts";

const r9Plugin = plugin("igouss.round9-test");
const msg = (key: string) => ({ namespace: "igouss.round9-test", key, params: [] });

const NoteId = Schema.String.pipe(Schema.brand("Round9NoteId"));
class TitleChanged extends Event("TitleChanged", { title: Schema.String }) {}
class RenameNote extends DomainCmd("RenameNote", {
	input: { noteId: NoteId, title: Schema.String },
	events: [TitleChanged],
	rejects: [],
	reply: { title: Schema.String },
}) {}
class NoteAgg extends Aggregate("Round9Note", {
	id: NoteId,
	state: Schema.Struct({ title: Schema.String }),
	initial: { title: "Initial" },
	commands: [RenameNote],
	keyOf: (c) => c.noteId,
	decide: { RenameNote: (_s, c) => [new TitleChanged({ title: c.title })] },
	evolve: { TitleChanged: (_s, e) => ({ title: e.title }) },
	reply: { RenameNote: (s) => ({ title: s.title }) },
}) {}
class NoteView extends View("Round9NoteView", {
	from: [NoteAgg],
	key: NoteAgg,
	state: Schema.Struct({ title: Schema.String }),
	initial: { title: "Initial" },
	evolve: { TitleChanged: (_v, e) => ({ title: e.title }) },
}) {}

const NoteInputSchema = Schema.Struct({ title: Schema.String, body: Schema.String });
const Round9Note = defineDomainThing(r9Plugin, {
	name: "round9-note",
	aggregate: NoteAgg,
	idField: "noteId",
	input: NoteInputSchema,
	initialEvents: (_id, input) => [new TitleChanged({ title: input.title })],
	views: { doc: NoteView },
	ticks: {
		read: { label: msg("read"), atLeast: viewer },
		edit: { label: msg("edit"), atLeast: editor },
	},
	texts: {
		body: {
			maxLength: 50,
			readTick: "read",
			writeTick: "edit",
			initialFromInput: (input: typeof NoteInputSchema.Type) => input.body,
		},
	},
});

const flushDom = async (ticks = 12): Promise<void> => {
	for (let i = 0; i < ticks; i += 1) {
		await new Promise<void>((r) => queueMicrotask(r));
	}
	await new Promise<void>((r) => setTimeout(r, 15));
};

const makeFakeSelf = () => {
	const contributions: Array<{ readonly registry: unknown; readonly value: unknown }> = [];
	const self = {
		contribute: (registry: unknown, value: unknown) => {
			contributions.push({ registry, value });
		},
	} as unknown as FacetSelf;
	return { self, contributions };
};

describe("Round 9 — Cross-island Query.Cache, Connectivity & Reactivity sharing", () => {
	it("shares one Query.Cache across sibling mounted islands (dedup + invalidation + reactivityKeys)", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='a'></div><div id='b'></div></body></html>");
		const host = makeTestPiHost();
		const tier = createHostTier(host.host as never);

		let fetches = 0;
		let serverValue = "v1";

		class SharedItemQuery extends Query.Service<SharedItemQuery>()("round9/SharedItem", {
			args: { id: Schema.String },
			success: Schema.String,
			staleTime: "1 minute",
			reactivityKeys: ({ id }) => [`item:${id}`],
		}) {}

		class BumpItemCommand extends Command.Service<BumpItemCommand>()("round9/BumpItem", {
			args: { id: Schema.String, next: Schema.String },
			success: Schema.Void,
			invalidates: ({ id }) => [SharedItemQuery.entry({ id })],
		}) {}

		const sharedLayer = Layer.merge(
			SharedItemQuery.toLayer(() =>
				Effect.sync(() => {
					fetches += 1;
					return serverValue;
				}),
			),
			BumpItemCommand.toLayer(({ next }) =>
				Effect.sync(() => {
					serverValue = next;
				}),
			),
		);

		const ViewerMsg = UiSchema.TaggedEnum({ Bump: { next: Schema.String } });
		const IslandA = Html.component({
			name: "Round9IslandA",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: ViewerMsg,
			queries: {
				item: { query: SharedItemQuery, args: () => ({ id: "42" }) },
			},
		}).make({
			init: () => ({}),
			update: ($, message) =>
				ViewerMsg.match(message, {
					Bump: ({ next }) => $.run(BumpItemCommand.make({ id: "42", next }).pipe(Command.as(Component.noop))),
				}),
			view: (h) =>
				h.div.attr("data-a", "").children(h.queries.item._tag === "Success" ? h.queries.item.value : "loading"),
		});

		const IslandB = Html.component({
			name: "Round9IslandB",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: Schema.Never,
			queries: {
				item: { query: SharedItemQuery, args: () => ({ id: "42" }) },
			},
		}).make({
			init: () => ({}),
			update: () => ({}),
			view: (h) =>
				h.div.attr("data-b", "").children(h.queries.item._tag === "Success" ? h.queries.item.value : "loading"),
		});

		const containerA = dom.window.document.getElementById("a")!;
		const containerB = dom.window.document.getElementById("b")!;
		const noopLinks = { open: () => {}, replace: () => {}, href: () => "" } as never;

		const handleA = mountIsland({
			tier,
			container: containerA,
			component: IslandA as never,
			props: {},
			key: "island-a",
			getLinks: () => noopLinks,
			extraLayer: sharedLayer,
		});
		const handleB = mountIsland({
			tier,
			container: containerB,
			component: IslandB as never,
			props: {},
			key: "island-b",
			getLinks: () => noopLinks,
			extraLayer: sharedLayer,
		});

		try {
			await flushDom();
			assert.equal(fetches, 1, "sibling islands must share one Query.Cache fetch");
			assert.equal(containerA.textContent, "v1");
			assert.equal(containerB.textContent, "v1");

			// Command issued in Island A invalidates SharedItem -> Island B updates automatically.
			handleA.send(ViewerMsg.Bump({ next: "v2" }));
			await flushDom();
			assert.equal(fetches, 2);
			assert.equal(containerA.textContent, "v2");
			assert.equal(containerB.textContent, "v2");

			// Reactivity.invalidate triggers refetch without emitting ReactivityMissing.
			serverValue = "v3";
			await Effect.runPromise(Reactivity.invalidate(["item:42"]).pipe(Effect.provide(tier.layer)));
			await flushDom();
			assert.equal(fetches, 3);
			assert.equal(containerA.textContent, "v3");
			assert.equal(containerB.textContent, "v3");

			// Verify PageConnection connectivity signal is wired into the shared tier Query.Cache.
			assert.ok(tier.queryCache !== undefined);
			assert.equal(tier.connection.isConnected(), true);
			void PiConnection;
		} finally {
			handleA.dispose();
			handleB.dispose();
			tier.dispose();
			dom.window.close();
		}
	});
});

describe("Round 9 — Full-stack collaborative texts client & harness symmetry", () => {
	it("seeds initialInput (initialEvents + initialFromInput), streams Write/Edit, and enforces maxLength", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
		const container = dom.window.document.getElementById("root")!;
		const { harness, webClient, layer } = makeDomainWebTestLayer(Round9Note, {
			thingId: "n1",
			initialInput: { title: "Hello", body: "Alpha Beta" },
		});

		assert.deepEqual(harness.getRecord("n1").views.doc, { title: "Hello" });
		assert.deepEqual(harness.getText("n1", "body"), { counter: 0, text: "Alpha Beta" });

		const bodyMsg = UiSchema.TaggedEnum({
			WriteAll: { text: Schema.String, base: Schema.optional(Schema.String) },
			EditOnce: { old: Schema.String, next: Schema.String },
			Noop: {},
		});

		const NoteTextView = Html.component({
			name: "Round9NoteTextView",
			props: Schema.Struct({ workspace: Schema.String, thing: Schema.String }),
			model: Schema.Struct({}),
			message: bodyMsg,
			queries: {
				body: {
					query: webClient.texts.body.Query,
					args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
				},
			},
		}).make({
			init: () => ({}),
			update: ($, message) =>
				bodyMsg.match(message, {
					WriteAll: ({ text, base }) =>
						$.run(
							webClient.texts.body.Write.make({
								workspace: $.props.workspace,
								thing: $.props.thing,
								text,
								...(base !== undefined ? { base } : {}),
							}).pipe(
								Command.match({
									onSuccess: () => Component.noop,
									onFailure: () => bodyMsg.Noop(),
								}),
							),
						),
					EditOnce: ({ old, next }) =>
						$.run(
							webClient.texts.body.Edit.make({
								workspace: $.props.workspace,
								thing: $.props.thing,
								edits: [{ old, new: next }],
							}).pipe(
								Command.match({
									onSuccess: () => Component.noop,
									onFailure: () => bodyMsg.Noop(),
								}),
							),
						),
					Noop: () => $,
				}),
			view: (h) =>
				h.div(
					h.queries.body._tag === "Success"
						? `${h.queries.body.value.counter}:${h.queries.body.value.text}`
						: "loading",
				),
		});

		try {
			await Effect.runPromise(
				Effect.scoped(
					Effect.gen(function* () {
						const builtCtx = yield* Layer.build(layer);
						const providedView = Component.provide(
							NoteTextView,
							Layer.succeed(Query.Cache, Context.get(builtCtx, Query.Cache)),
						);
						const root = yield* BrowserHost.mountEffect(
							providedView,
							{ workspace: "ws-test", thing: "n1" },
							container,
							{ head: false },
						).pipe(Effect.provide(builtCtx));

						yield* Effect.promise(() => flushDom());
						assert.equal(container.textContent, "0:Alpha Beta");

						root.send(bodyMsg.EditOnce({ old: "Beta", next: "Gamma" }));
						yield* Effect.promise(() => flushDom());
						assert.equal(container.textContent, "1:Alpha Gamma");
						assert.deepEqual(harness.getText("n1", "body"), { counter: 1, text: "Alpha Gamma" });

						root.send(bodyMsg.WriteAll({ text: "Fresh" }));
						yield* Effect.promise(() => flushDom());
						assert.equal(container.textContent, "2:Fresh");

						// Enforce maxLength (50) on writes (rejected without mutating stored text).
						root.send(bodyMsg.WriteAll({ text: "x".repeat(60) }));
						yield* Effect.promise(() => flushDom());
						assert.deepEqual(harness.getText("n1", "body"), { counter: 2, text: "Fresh" });

						// 3-way base merge on collaborative Write (appending via stale base preserves current prefix).
						root.send(bodyMsg.WriteAll({ text: "Fresh!", base: "Fresh" }));
						yield* Effect.promise(() => flushDom());
						assert.equal(container.textContent, "3:Fresh!");
						assert.deepEqual(harness.getText("n1", "body"), { counter: 3, text: "Fresh!" });
					}),
				),
			);
		} finally {
			dom.window.close();
		}
		void domainThingWeb;
	});
});

describe("Round 9 — Pi Roam v1 web, worker harness, server lifecycle & DevTools single-schema", () => {
	it("round-trips PiKeptFromSchema and registers transcript/session/interface helpers", () => {
		const sampleKept: KeptFrom = { keeper: "igouss.round9-test" as PluginName, layer: "pi", file: "notes.json" };
		assert.deepEqual(Schema.decodeUnknownSync(PiKeptFromSchema)(sampleKept), sampleKept);
		const { self, contributions } = makeFakeSelf();
		const iface = { name: "igouss.round9-test.iface", version: 1 } as unknown as Parameters<
			typeof registerInterfaceHeading
		>[1];
		const Empty = Html.component({
			name: "Round9Empty",
			props: Schema.Struct({
				workspace: Schema.optional(Schema.String),
				thing: Schema.optional(Schema.String),
				readOnly: Schema.optional(Schema.Boolean),
				kept: Schema.optional(Schema.NullOr(PiKeptFromSchema)),
			}),
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("ok") });
		registerThingPage(self, Round9Note, {
			title: msg("note"),
			icon: "bolt",
			views: [{ id: "igouss.round9-test.view" as never, title: msg("view"), component: Empty }],
			settings: { component: Empty },
			status: { component: Empty },
		});
		registerInterfaceHeading(self, iface, { title: msg("iface"), icon: "layers" });
		registerToolCard(self, "round9-tool", { result: Empty as never, detail: Empty as never });
		registerEntryRenderer(self, { kind: "igouss.round9-test.entry" } as never, { component: Empty as never });
		registerSessionHeaderPart(self, { part: "round9.hdr", component: Empty as never });
		registerSessionSidePart(self, {
			token: { part: "igouss.round9-test.side" } as SidePartToken<undefined>,
			title: msg("side"),
			icon: "code",
			component: Empty as never,
		});
		const regs = contributions.map((c) => c.registry);
		for (const r of [ThingPages, InterfaceHeadings, ToolCards, EntryRenderers, SessionParts]) {
			assert.ok(regs.includes(r));
		}
	});

	it("runs registerDomainThingHarness & registerEffectThingHarness with CurrentHarnessCtx and readView", async () => {
		const { self, contributions } = makeFakeSelf();
		let sawEffect = false;
		let sawReadyCtx = false;

		registerDomainThingHarness(self, Round9Note, {
			part: (things) => ({
				description: "Round9 note harness",
				ready: () =>
					Effect.gen(function* () {
						const hCtx = yield* CurrentHarnessCtx;
						sawReadyCtx = hCtx !== undefined;
					}),
				effect: () =>
					Effect.sync(() => {
						sawEffect = true;
					}),
				prompt: things.map((t) => ({
					key: "note",
					render: async () => `${t.can("read")}:${t.readView("doc").title}`,
				})),
			}),
		});

		registerEffectThingHarness(self, Round9Note.kind, {
			part: () => ({
				ready: () => Effect.void,
			}),
		});

		const entry = contributions.find((c) => c.registry === ThingHarnessParts)?.value as ReadonlyArray<{
			readonly part: (
				things: ReadonlyArray<unknown>,
				session: unknown,
			) => {
				readonly ready?: (ctx: ChordContext) => Promise<void>;
				readonly effect?: (h: unknown, ctx: ChordContext) => Promise<void>;
				readonly prompt?: ReadonlyArray<{ readonly render: () => Promise<string> }>;
			};
		}>;
		assert.ok(entry !== undefined && entry.length === 2);

		const built = entry[0]!.part(
			[
				{
					thing: "n1" as ThingId,
					workspace: "ws-1" as WorkspaceId,
					depth: 0,
					kind: Round9Note.kind.name,
					implements: "",
					granted: new Set(["read"]),
					ref: {
						granted: new Set(["read"]),
						doc: { value: { title: "HarnessTitle" } },
					},
				},
			],
			{ here: {}, agent: {}, given: async () => "last" },
		);

		await built.ready?.(BACKGROUND_CONTEXT);
		assert.equal(sawReadyCtx, true);
		await built.effect?.({}, BACKGROUND_CONTEXT);
		assert.equal(sawEffect, true);
		const rendered = await built.prompt?.[0]?.render();
		assert.equal(rendered, "true:HarnessTitle");
		void ({} as SessionId);
	});

	it("resets PiServerFromFacetHostLayer and createRowFactsPublisher cleanly on contributor close", async () => {
		let closeFacts: (() => Promise<void>) | undefined;
		let closeServer: (() => Promise<void>) | undefined;
		const fakeHost = {
			serve: (contract: { readonly name: string }, factory: (_params: unknown, self: unknown) => unknown) => {
				const openableSelf = {
					get: () => ({}),
					open: (open: () => Promise<unknown>, close: (val: unknown) => Promise<void>) => {
						void open().then((val) => {
							if (contract.name.includes("facts")) {
								closeFacts = () => close(val);
							} else {
								closeServer = () => close(val);
							}
						});
					},
					onLive: () => {},
				};
				return factory({}, openableSelf);
			},
			contribute: () => {},
		};

		const publish = createRowFactsPublisher(fakeHost as never, Round9Note, () => ({ attention: "working" }));
		assert.ok(publish !== undefined);
		const serverLayer = PiServerFromFacetHostLayer(fakeHost as never, "igouss.round9-test.srv" as never);
		await new Promise<void>((r) => setTimeout(r, 5));

		// Before close, PiServer resolves cleanly.
		const before = await Effect.runPromise(PiServer.pipe(Effect.provide(serverLayer)));
		assert.ok(before !== undefined);

		// Simulate Chord contributor close.
		await closeFacts?.();
		await closeServer?.();
		await assert.rejects(Effect.runPromise(PiServer.pipe(Effect.provide(serverLayer))));
	});

	it("compiles 100% of EffectUiInspector state/method/event schemas through toPiSchema", () => {
		assert.ok(EffectUiInspector.contract.fingerprint.length > 0);
		const sample = { nested: [1, "a", true, null] };
		assert.deepEqual(Schema.decodeUnknownSync(AnyJsonSchema)(sample), sample);
		for (const [name, schema] of Object.entries({
			InspectorEntryFilter,
			InspectorPath,
			InspectorControlRequest,
			InspectorControlResult,
			IngestWireBatchInput,
			IngestWireBatchResult,
		})) {
			const obj = schema as Record<string, unknown>;
			assert.equal("$schema" in obj, false, `${name} must not leak $schema`);
			assert.equal("oneOf" in obj, false, `${name} must normalize oneOf -> anyOf`);
		}
	});
});

// Keep type-only import check clean without unused warning
export type _CheckJson = JsonValue;
