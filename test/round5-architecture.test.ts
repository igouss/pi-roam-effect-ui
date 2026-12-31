// Round 5 architectural verification suite:
// 1. Zero-cast `ThingCallMiddleware` + `DomainTextsMiddleware` + `PiServerMiddleware` in `decide` & `transitions`
// 2. Effect-returning `onMaking` / `onMade` / `onDeleted` hooks & typed `rowFacts` on `serveDomainThing`
// 3. `domainThingWeb` canonical query memoization & typed 3rd-pillar `subscriptions`
// 4. Canonical lossless Pi Roam ID schemas (`PiViewIdSchema`, `TargetSchema`, `DestinationSchema`),
//    `SetPageSlot.forSlot` / `RemovePageSlot.forSlot`, `PiRoute.typed<P>()`, and `*Effect` methods
// 5. `Deferred`-backed `InspectorBackend.requestControl` timeout & resolution + CSP-safe `webmcp.ts`

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	checkValue,
	editor,
	plugin,
	type ThingId,
	VIEW_ID_PATTERN,
	type ViewId,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { PageSlot } from "@earendil-works/pi-roam/v1/web";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as CommandUi from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as Locator from "effect/ui/testing/Locator";
import { createBrowserDevToolsSink } from "../plugins/effect-ui-devtools/browser-sink.ts";
import { DEFAULT_INSPECTOR_CONFIG } from "../plugins/effect-ui-devtools/contract.ts";
import { createInspectorBackend } from "../plugins/effect-ui-devtools/inspector-backend.ts";
import type { ModelContextLike, WebMcpToolDefinition } from "../plugins/effect-ui-devtools/webmcp.ts";
import {
	Aggregate,
	Command,
	CurrentThingCall,
	DomainTexts,
	DomainTextsMiddleware,
	defineDomainThing,
	Event,
	executeDomainCommand,
	ThingCallMiddleware,
	View,
} from "../src/domain/index.ts";
import { PiViewIdSchema, PiWorkspaceIdSchema, toPiSchema } from "../src/schema.ts";
import { PiServer, PiServerMiddleware } from "../src/server/index.ts";
import { DestinationSchema, PiLinks, TargetSchema } from "../src/services/links.ts";
import { GoRoute, PiRoute, ReplaceRoute } from "../src/services/route.ts";
import { RemovePageSlot, SetPageSlot } from "../src/services/slots.ts";
import { PiTheme } from "../src/services/theme.ts";
import { HtmlLocator, HtmlScene, makeDomainTestHarness, makeTestPiLayer } from "../src/testing/index.ts";
import { domainThingWeb } from "../src/web/index.ts";

const p = plugin("igouss.round5-test");
const label = (text: string) => ({ namespace: "igouss.round5-test", key: text, params: [] });

describe("Round 5 — Zero-cast middleware, canonical query memoization & typed events", () => {
	const NoteId = Schema.String.pipe(Schema.brand("Round5NoteId"));
	class NoteUpdated extends Event("NoteUpdated", {
		body: Schema.String,
		actorThing: Schema.String,
	}) {}
	class UpdateNote extends Command("UpdateNote", {
		input: { noteId: NoteId, text: Schema.String },
		middleware: [ThingCallMiddleware, DomainTextsMiddleware],
		events: [NoteUpdated],
		reply: { length: Schema.Int },
	}) {}
	class NoteAgg extends Aggregate("Round5Note", {
		id: NoteId,
		state: Schema.Struct({ body: Schema.String }),
		initial: { body: "" },
		commands: [UpdateNote],
		keyOf: (c) => c.noteId,
		decide: {
			UpdateNote: (_state, cmd) =>
				Effect.gen(function* () {
					const call = yield* CurrentThingCall;
					const texts = yield* DomainTexts;
					assert.ok(texts !== undefined);
					return [new NoteUpdated({ body: cmd.text, actorThing: call.thing })];
				}),
		},
		evolve: {
			NoteUpdated: (_s, e) => ({ body: e.body }),
		},
		reply: {
			UpdateNote: (s) => ({ length: s.body.length }),
		},
	}) {}
	class NoteView extends View("Round5NoteView", {
		from: [NoteAgg],
		key: NoteAgg,
		state: Schema.Struct({ body: Schema.String }),
		initial: { body: "" },
		evolve: { NoteUpdated: (_v, e) => ({ body: e.body }) },
	}) {}

	const NoteThing = defineDomainThing(p, {
		name: "round5-note",
		aggregate: NoteAgg,
		idField: "noteId",
		views: { note: NoteView },
		events: {
			noteUpdated: { schema: NoteUpdated, tick: "read" },
		},
		ticks: {
			read: { label: label("read"), atLeast: viewer },
			edit: { label: label("edit"), atLeast: editor },
		},
	});

	it("typechecks zero-cast decide with ThingCallMiddleware, DomainTextsMiddleware & PiServerMiddleware", async () => {
		const ServerCmd = Command("ServerCheck", {
			input: { noteId: NoteId },
			middleware: [PiServerMiddleware],
			events: [NoteUpdated],
		});
		assert.equal(ServerCmd.tag, "ServerCheck");
		assert.ok(PiServer !== undefined);

		const executed = await Effect.runPromise(
			executeDomainCommand(
				NoteThing,
				NoteThing.makeEmptyRecord(),
				"n-1",
				"UpdateNote",
				{ text: "hello" },
				{
					thing: "n-1" as ThingId,
					workspace: "ws-1" as WorkspaceId,
					caller: { kind: "person" },
					granted: ["read", "edit"],
				},
				{
					texts: {
						read: () => Effect.succeed({ counter: 1, text: "hello" }),
						setText: (_s, text) => Effect.succeed({ counter: 2, text }),
						replace: () => Effect.succeed({ counter: 3, text: "hello" }),
						quote: () => Effect.succeed([]),
					},
				},
			),
		);
		assert.equal(executed.outcome._tag, "Accepted");
		if (executed.outcome._tag === "Accepted") {
			assert.deepEqual(executed.outcome.reply, { length: 5 });
		}
	});

	it("memoizes domainThingWeb query tags and exposes typed 3rd-pillar subscriptions", async () => {
		const a = domainThingWeb(NoteThing);
		const b = domainThingWeb(NoteThing);
		const c = domainThingWeb(NoteThing, {
			optimistic: {
				UpdateNote: {
					note: (_cur, { text }) => ({ body: text }),
				},
			},
		});
		assert.equal(a, b);
		assert.equal(a.queries.note, c.queries.note);

		const harness = makeDomainTestHarness(NoteThing, { thingId: "n-sub" });
		const typedRec = harness.getRecord("n-sub");
		assert.equal(typedRec.state.body, "");
		assert.equal(typedRec.views.note.body, "");

		const sub = a.subscriptions.noteUpdated({ workspace: "ws-test", thing: "n-sub" }, (ev) => ({
			_tag: "Got" as const,
			body: ev.body,
			actorThing: ev.actorThing,
		}));

		const received: Array<{ readonly _tag: "Got"; readonly body: string; readonly actorThing: string }> = [];
		await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* sub.stream.pipe(
					Stream.take(1),
					Stream.runForEach((msg) => Effect.sync(() => received.push(msg))),
					Effect.provide(harness.layer),
					Effect.forkScoped,
				);
				yield* Effect.yieldNow;
				yield* harness.invokeCommand("n-sub", "UpdateNote", { text: "live-event" });
				yield* Fiber.join(fiber);
			}).pipe(Effect.scoped),
		);
		assert.deepEqual(received, [{ _tag: "Got", body: "live-event", actorThing: "n-sub" }]);
	});
});

describe("Round 5 — Canonical Pi Roam ID schemas & typed *Effect service helpers", () => {
	it("validates ViewId pattern, round-trips toPiSchema losslessly, and decodes Target/Destination without casts", () => {
		const validId = "igouss.demo-app";
		assert.equal(Schema.decodeUnknownSync(PiViewIdSchema)(validId), validId);
		assert.throws(() => Schema.decodeUnknownSync(PiViewIdSchema)("BAD VIEW ID!"));

		const compiled = toPiSchema(PiViewIdSchema);
		assert.equal(checkValue(compiled, validId), undefined);
		assert.notEqual(checkValue(compiled, "NOT VALID"), undefined);
		assert.equal((compiled as { readonly pattern?: string }).pattern, VIEW_ID_PATTERN);

		const target = Schema.decodeUnknownSync(TargetSchema)({
			kind: "workspace",
			workspace: "ws-1" as WorkspaceId,
		});
		assert.equal(target.kind, "workspace");

		const dest = Schema.decodeUnknownSync(DestinationSchema)({
			kind: "view",
			view: "igouss.demo-app" as ViewId,
			piece: ["tab"],
		});
		assert.equal(dest.kind, "view");
		assert.equal(Schema.decodeUnknownSync(PiWorkspaceIdSchema)("ws-99"), "ws-99");
	});

	it("supports SetPageSlot.forSlot, RemovePageSlot.forSlot, PiRoute.typed, GoRoute.to, and *Effect methods", async () => {
		const testPi = makeTestPiLayer({ initialRoute: { tab: "home" }, initialThemeMode: "light" });
		const DemoSlot = { name: "round5.flag", initial: "off", stored: false } as unknown as PageSlot<"off" | "on">;

		await Effect.runPromise(
			Effect.gen(function* () {
				const route = yield* PiRoute.typed<{ readonly tab: string }>();
				assert.equal(route.value().tab, "home");
				yield* route.goEffect({ tab: "settings" });
				assert.equal(route.value().tab, "settings");
				yield* route.replaceEffect({ tab: "about" });
				assert.equal(route.value().tab, "about");

				const links = yield* PiLinks;
				yield* links.openEffect({ kind: "workspace", workspace: "ws-1" as WorkspaceId });
				yield* links.replaceEffect({ kind: "workspace", workspace: "ws-2" as WorkspaceId });
				assert.equal(testPi.links.calls().length, 2);

				const theme = yield* PiTheme;
				yield* theme.setModeEffect("dark");
				assert.equal(theme.mode(), "dark");
			}).pipe(Effect.provide(testPi.layer)),
		);

		const Panel = Html.component({
			name: "Round5SlotRoutePanel",
			model: Schema.Struct({ done: Schema.Boolean }),
			message: Schema.Union([
				Schema.Struct({ _tag: Schema.Literal("Go") }),
				Schema.Struct({ _tag: Schema.Literal("Done") }),
			]),
		}).make({
			init: () => ({ done: false }),
			update: ($, msg) =>
				msg._tag === "Go"
					? $.run(
							SetPageSlot.forSlot(DemoSlot, "on").pipe(CommandUi.map(() => ({ _tag: "Done" as const }))),
							RemovePageSlot.forSlot(DemoSlot).pipe(CommandUi.map(() => ({ _tag: "Done" as const }))),
							GoRoute.to({ tab: "next" }).pipe(CommandUi.map(() => ({ _tag: "Done" as const }))),
							ReplaceRoute.to({ tab: "final" }).pipe(CommandUi.map(() => ({ _tag: "Done" as const }))),
						)
					: $.evolve({ done: true }),
			view: (h, model) =>
				h.div(
					h.span(model.done ? "ok" : "wait"),
					h.button("Go").on("click", () => ({ _tag: "Go" as const })),
				),
		});

		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(Panel, {});
				scene
					.click(HtmlLocator.role("button", { name: "Go" }))
					.resolve(SetPageSlot, Component.noop)
					.resolve(RemovePageSlot, Component.noop)
					.resolve(GoRoute, Component.noop)
					.resolve(ReplaceRoute, Component.noop)
					.expect(Locator.text("ok"))
					.toExist();
			}).pipe(Effect.scoped),
		);
		testPi.dispose();
	});
});

describe("Round 5 — Deferred DevTools control timeouts & CSP-safe WebMCP bridge", () => {
	it("resolves and times out InspectorBackend.requestControl using Effect Deferred", async () => {
		const backend = createInspectorBackend({ controlTimeoutMs: 40 });
		backend.reportSessionMeta({ session: "s-1", connected: true });

		// Reply path
		const unsub = backend.subscribeControlRequests((req) => {
			backend.replyControlResult({ id: req.id, ok: true, result: { echoed: req.kind } });
		});
		const reply = await backend.requestControl({ session: "s-1", kind: "resume" });
		assert.deepEqual(reply, { echoed: "resume" });
		unsub();

		// Timeout path (no listener replies)
		await assert.rejects(() => backend.requestControl({ session: "s-1", kind: "resume" }));
		backend.dispose();
	});

	it("registers effect_ui_* WebMCP tools, gates dispatch, reports webMcpRegistered, and unregisters on dispose", async () => {
		const active = new Map<string, WebMcpToolDefinition>();
		const signals: Array<AbortSignal | undefined> = [];
		const modelContext: ModelContextLike = {
			registerTool: (tool, options) => {
				active.set(tool.name, tool);
				signals.push(options?.signal);
				options?.signal?.addEventListener(
					"abort",
					() => {
						if (active.get(tool.name) === tool) active.delete(tool.name);
					},
					{ once: true },
				);
			},
		};

		const metas: Array<{ readonly webMcpRegistered?: boolean | undefined }> = [];
		const ctrl = createBrowserDevToolsSink({ modelContext });

		assert.equal(active.has("effect_ui_list_sessions"), true);
		assert.equal(active.has("effect_ui_dispatch"), false);

		ctrl.setConnection({
			config: { ...DEFAULT_INSPECTOR_CONFIG, dispatchAllowed: true },
			streamCap: {
				ingestWireBatch: async () => ({ acceptedCount: 0, lastIngestedSeq: 0 }),
				replyControlResult: async () => ({ ok: true }),
				reportSessionMeta: async (meta) => {
					metas.push(meta);
					return { ok: true };
				},
			},
		});
		assert.equal(active.has("effect_ui_dispatch"), true);

		const unregisterRoot = ctrl.sink.controllables!.register({
			session: "web-s1",
			path: "/Round5",
			pause: () => Effect.succeed({ fellBack: [], fallbacks: [], skipped: [], topLayer: false }),
			resume: Effect.void,
			instance: () => undefined,
		});
		assert.equal(metas.at(-1)?.webMcpRegistered, true);

		unregisterRoot();
		ctrl.dispose();
		assert.equal(active.size, 0);
		assert.equal(
			signals.every((s) => s?.aborted === true),
			true,
		);
	});
});
