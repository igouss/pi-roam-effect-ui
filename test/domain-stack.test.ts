// Full-stack `@alchemy.run/domain` + real SQLite `kindServer` + worker tools +
// `EffectUiInspector` server/worker integration suite.

import assert from "node:assert/strict";
import * as Option from "effect/Option";
import { describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	createHost,
	defineFacet,
	editor,
	memoryLinkPair,
	type PiRoamPrincipal,
	plugin,
	Session,
	type SessionId,
	until,
	viewer,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { kindServer, runTool, toolNames } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { KindTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { MAX_NOTES_LENGTH } from "../examples/smoke-consumer/domain.ts";
import smokeServer from "../examples/smoke-consumer/server.ts";
import smokeWorker from "../examples/smoke-consumer/worker.ts";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";
import devtoolsWorker from "../plugins/effect-ui-devtools/worker.ts";
import {
	Aggregate,
	Command as DomainCmd,
	CurrentThingCall,
	defineDomainThing,
	domainMetaOf,
	Event,
	predictDomainView,
	Rejection,
	View,
} from "../src/domain/index.ts";
import { serveDomainThing } from "../src/domain/server.ts";
import { domainThingTools, domainThingToolVerbs } from "../src/domain/worker.ts";
import { toPiSchema } from "../src/schema.ts";
import { makeDomainTestHarness } from "../src/testing/index.ts";

// Custom async-Effect + push-event aggregate to exercise OCC retries, CurrentThingCall, and events.
const labPlugin = plugin("igouss.lab-test");
const labMsg = (key: string) => ({ namespace: "igouss.lab-test", key, params: [] });

const LabId = Schema.String.pipe(Schema.brand("LabId"));
class BlankNote extends Rejection("BlankNote", {}) {}
class NoteAdded extends Event("NoteAdded", { text: Schema.String, authorKind: Schema.String }) {}
class AddNote extends DomainCmd("AddNote", {
	input: { labId: LabId, text: Schema.String },
	events: [NoteAdded],
	rejects: [BlankNote],
	reply: { count: Schema.Int },
}) {}

class LabAgg extends Aggregate("Lab", {
	id: LabId,
	state: Schema.Struct({ notes: Schema.Array(Schema.String) }),
	initial: { notes: [] },
	commands: [AddNote],
	keyOf: (c) => c.labId,
	decide: {
		AddNote: (_state, cmd) =>
			Effect.gen(function* () {
				if (cmd.text.trim().length === 0) return yield* new BlankNote();
				const call = yield* CurrentThingCall;
				yield* Effect.sleep("2 millis");
				return [new NoteAdded({ text: cmd.text.trim(), authorKind: call.callerKind })];
			}) as never,
	},
	evolve: {
		NoteAdded: (state, ev) => ({ notes: [...state.notes, ev.text] }),
	},
	reply: {
		AddNote: (state) => ({ count: state.notes.length }),
	},
}) {}

class LabView extends View("LabView", {
	from: [LabAgg],
	key: LabAgg,
	state: Schema.Struct({ notes: Schema.Array(Schema.String), lastAuthor: Schema.String }),
	initial: { notes: [], lastAuthor: "" },
	evolve: {
		NoteAdded: (v, ev) => ({ notes: [...v.notes, ev.text], lastAuthor: ev.authorKind }),
	},
}) {}

const LabThing = defineDomainThing(labPlugin, {
	name: "lab",
	aggregate: LabAgg,
	idField: "labId",
	views: { summary: LabView },
	input: Schema.Struct({}),
	summary: {
		version: 1,
		schema: toPiSchema(Schema.Struct({ noteCount: Schema.Int })),
		fields: [],
	},
	events: { NoteAdded },
	ticks: {
		read: { label: labMsg("read"), atLeast: viewer },
		edit: { label: labMsg("edit"), atLeast: editor },
	},
});

describe("Domain test harness & optimistic prediction", () => {
	it("executes SmokeDoc sync commands, rejections, and pure optimistic prediction", async () => {
		const h = makeDomainTestHarness(SmokeDoc, {
			input: { title: "Seed", notes: "Hello" },
		});
		assert.deepEqual(h.view("doc"), { title: "Seed", enabled: true, notes: "Hello" });

		const emptyRej = await h.dispatch("ConfigureSmokeDoc", { title: "   ", notes: "x" });
		assert.equal(emptyRej._tag, "Rejected");
		assert.equal(emptyRej.rejection._tag, "TitleEmpty");

		const longRej = await h.dispatch("ConfigureSmokeDoc", {
			title: "Ok",
			notes: "x".repeat(MAX_NOTES_LENGTH + 1),
		});
		assert.equal(longRej._tag, "Rejected");
		assert.equal(longRej.rejection._tag, "NotesTooLong");

		const accepted = await h.dispatch("ConfigureSmokeDoc", { title: "Updated", notes: "Saved" });
		assert.equal(accepted._tag, "Accepted");
		assert.deepEqual(h.view("doc"), { title: "Updated", enabled: true, notes: "Saved" });

		// Optimistic prediction folds pure decide + View.evolve without server round-trip
		const smokeMeta = domainMetaOf(SmokeDoc);
		const toggleMeta = smokeMeta.commandMeta.get("ToggleSmokeDoc")!;
		const predicted = predictDomainView(
			smokeMeta.aggregate,
			smokeMeta.views.doc,
			h.view("doc"),
			toggleMeta.cls,
			{ docId: "thing-test", enabled: false },
			"thing-test",
		);
		assert.equal(Option.isSome(predicted), true);
		assert.deepEqual(Option.getOrUndefined(predicted), { title: "Updated", enabled: false, notes: "Saved" });
	});
});

describe("Real SQLite kindServer + Worker Tools + DevTools Integration", () => {
	it("runs SmokeDoc & LabThing end-to-end with OCC, push events, live revocation, reload, and worker tools", async (t) => {
		const labServer = defineFacet((host, self) => {
			serveDomainThing(host, self, LabThing, {
				rowFacts: ({ views }) => {
					const noteCount = views.summary.notes.length;
					return {
						summary: { noteCount },
						attention: noteCount > 0 ? "working" : "none",
					};
				},
			});
		});
		const labWorker = defineFacet((_host, self) => {
			domainThingTools(self, LabThing);
		});

		const n = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc,
			BACKGROUND_CONTEXT,
			[
				{ name: "igouss.lab-test", facet: labServer },
				{ name: "igouss.effect-ui-devtools", facet: devtoolsServer },
			],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b11" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		t.after(async () => {
			try {
				await workerHost.close(BACKGROUND_CONTEXT);
			} finally {
				await n.close();
			}
		});

		const ws = await n.workspace(session);
		const docId = await n.thingIn(ws, "Doc One", { title: "Alpha", notes: "Initial notes" });
		const labId = await n.things.make(
			{
				kind: LabThing.name,
				name: "Lab One",
				workspace: ws,
				input: {},
				by: { kind: "plugin", plugin: "igouss.lab-test" as never },
			},
			BACKGROUND_CONTEXT,
		);

		await n.things.make(
			{
				kind: EffectUiInspector.name,
				name: "Effect UI Inspector",
				workspace: n.pi,
				input: {},
				by: { kind: "plugin", plugin: "igouss.effect-ui-devtools" as never },
			},
			BACKGROUND_CONTEXT,
		);
		await n.role(n.pi, n.pi, { kind: "agent", session }, "viewer");
		const leo = await n.person("Leo", ws);
		const sam = await n.person("Sam", ws);
		await n.role(ws, docId, { kind: "person", person: sam.person }, "viewer");

		// 1. Live permissions & revocation
		const samGranted = await n.granted(sam, ws, docId);
		assert.equal(samGranted.includes("doc"), true);
		assert.equal(samGranted.includes("configureSmokeDoc"), false);

		await n.holding(sam, ws, docId, async (samRef, ctx) => {
			await n.role(ws, docId, { kind: "person", person: sam.person }, "none");
			await until(samRef.state, (s) => s.kind === "failed" && s.cause.kind === "denied", ctx);
		});

		// 2. Sync fast-path commands + typed wire Rejection
		await n.holding(leo, ws, docId, async (ref, ctx) => {
			assert.ok(ref.configureSmokeDoc, "Expected configureSmokeDoc to be granted to Editor");
			assert.ok(ref.doc, "Expected doc view to be granted to Editor");
			const rej = await ref.configureSmokeDoc({ title: "  ", notes: "bad" }, ctx);
			assert.equal(rej._tag, "Rejected");
			assert.equal(rej.rejection._tag, "TitleEmpty");

			const ok = await ref.configureSmokeDoc({ title: "Beta", notes: "Persisted" }, ctx);
			assert.equal(ok._tag, "Accepted");
			await until(ref.doc, (d) => d.title === "Beta", ctx);
		});

		// 3. Concurrent async OCC + CurrentThingCall + Chord push event
		const labRef = await n.host.get(LabThing.contract, { workspace: ws, thing: labId }, BACKGROUND_CONTEXT);
		try {
			const received: Array<{ text: string; authorKind: string }> = [];
			const sub = await (labRef as any).NoteAdded.on(
				async (ev: { value: { text: string; authorKind: string } }) => {
					received.push(ev.value);
				},
				BACKGROUND_CONTEXT,
			);
			try {
				const [r1, r2, r3] = await Promise.all([
					(labRef as any).addNote({ text: "first" }, BACKGROUND_CONTEXT),
					(labRef as any).addNote({ text: "second" }, BACKGROUND_CONTEXT),
					(labRef as any).addNote({ text: "   " }, BACKGROUND_CONTEXT),
				]);
				assert.equal(r1._tag, "Accepted");
				assert.equal(r2._tag, "Accepted");
				assert.equal(r3._tag, "Rejected");
				assert.equal(r3.rejection._tag, "BlankNote");

				const summary = await until(
					(labRef as any).summary,
					(s: { notes: string[]; lastAuthor: string }) => s.notes.length === 2,
					BACKGROUND_CONTEXT,
				);
				assert.deepEqual([...summary.notes].sort(), ["first", "second"]);
				assert.equal(summary.lastAuthor, "server");
				assert.equal(received.length, 2);
			} finally {
				await sub.stop();
			}
		} finally {
			labRef.release();
		}

		// 4. Live server reload preserves SQLite durable state!
		await n.reload();
		await n.holding(leo, ws, docId, async (rawRef, ctx) => {
			const doc = await until((rawRef as any).doc, (d: { title: string; notes: string }) => d.title === "Beta", ctx);
			assert.equal(doc.notes, "Persisted");
		});

		// 5. Real worker host + `domainThingTools` + `EffectUiInspector` tools!
		assert.deepEqual(domainThingToolVerbs(SmokeDoc), ["get-doc", "configure-smoke-doc", "toggle-smoke-doc"]);

		const [workerUp, workerDown] = memoryLinkPair();
		workerHost.connect(workerUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		n.host.accept(workerDown, { principal: { kind: "worker", session }, trusted: true }, BACKGROUND_CONTEXT);

		const loadRep = await workerHost.load(
			[
				{
					name: "pi.harness",
					facet: defineFacet((host) => {
						host.serve(KindTools, {
							compose: (table) =>
								new Map(table.flatMap((entry) => entry.value.map((item) => [item.kind, { ...entry, value: item }]))),
						});
					}),
				},
				{ name: "igouss.smoke-consumer", facet: smokeWorker },
				{ name: "igouss.lab-test", facet: labWorker },
				{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(loadRep.failed, []);

		const hereRef = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
		try {
			const toolsReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
			const smokeDecl = toolsReg.value.get(SmokeDoc.name)?.value;
			assert.ok(smokeDecl !== undefined);
			const smokePart = { tools: smokeDecl.tools({ here: hereRef } as any) };
			assert.deepEqual(toolNames(smokePart), ["configure-smoke-doc", "get-doc", "toggle-smoke-doc"]);

			const toolCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);
			const readRes = JSON.parse(await runTool(smokePart, "get-doc", { thing: docId }, toolCtx));
			assert.equal(readRes.title, "Beta");

			const toggleRes = JSON.parse(
				await runTool(smokePart, "toggle-smoke-doc", { thing: docId, enabled: false }, toolCtx),
			);
			assert.equal(toggleRes._tag, "Accepted");
			assert.equal(toggleRes.reply.enabled, false);

			// Exercise EffectUiInspector worker tools too!
			const dtDecl = toolsReg.value.get(EffectUiInspector.name)?.value;
			assert.ok(dtDecl !== undefined);
			const dtPart = { tools: dtDecl.tools({ here: hereRef } as any) };
			assert.equal(dtPart.tools.length, 12);
			const sessionsRes = JSON.parse(await runTool(dtPart, "list-sessions", {}, toolCtx));
			assert.deepEqual(sessionsRes, []);
		} finally {
			hereRef.release();
		}
	});
});
