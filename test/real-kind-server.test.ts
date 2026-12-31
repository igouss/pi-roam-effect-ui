// Zero-mock real SQLite multi-host integration suite using Pi Roam's official
// `kindServer`, `refused`, `runTool`, `toolNames`, `memoryLinkPair`, and `withChordHost`:
// - Real `DomainThing` persistence, live permission revocation, concurrent OCC retries
// - Real `plugin.textServer` collaborative texts + 3-way `base` merge + `maxLength`
// - Real `rowFacts` on `ThingsList` + live Chord push `events`
// - Live `n.reload()` preserving durable SQLite state & active holds
// - Real worker `KindTools` (`inEffectAt`), `registerDomainThingHarness` (`CurrentHarnessCtx.chord`),
//   and all 13 `EffectUiInspector` tools over real `withChordHost`

import assert from "node:assert/strict";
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
import { kindServer, refused, runTool, toolNames } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { KindTools, ThingHarnessParts } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";
import devtoolsWorker from "../plugins/effect-ui-devtools/worker.ts";
import {
	Aggregate,
	CurrentThingCall,
	Command as DomainCmd,
	DomainTexts,
	DomainTextsMiddleware,
	defineDomainThing,
	Event,
	Rejection,
	ThingCallMiddleware,
	View,
} from "../src/domain/index.ts";
import { serveDomainThing } from "../src/server/index.ts";
import { CurrentHarnessCtx, domainThingTools, registerDomainThingHarness } from "../src/worker/index.ts";

const labPlugin = plugin("igouss.lab-notebook");
const msg = (key: string) => ({ namespace: "igouss.lab-notebook", key, params: [] });

const NotebookId = Schema.String.pipe(Schema.brand("LabNotebookId"));
class TitleBlank extends Rejection("TitleBlank", {}) {}
class NotebookRenamed extends Event("NotebookRenamed", { title: Schema.String }) {}
class EntryAppended extends Event("EntryAppended", {
	text: Schema.String,
	author: Schema.String,
	noteLen: Schema.Int,
}) {}

class RenameNotebook extends DomainCmd("RenameNotebook", {
	input: { notebookId: NotebookId, title: Schema.String },
	events: [NotebookRenamed],
	rejects: [TitleBlank],
	reply: { title: Schema.String },
}) {}

class AppendStampedEntry extends DomainCmd("AppendStampedEntry", {
	input: { notebookId: NotebookId, text: Schema.String },
	events: [EntryAppended],
	rejects: [],
	reply: { count: Schema.Int },
	middleware: [ThingCallMiddleware, DomainTextsMiddleware],
}) {}

class NotebookAgg extends Aggregate("LabNotebook", {
	id: NotebookId,
	state: Schema.Struct({
		title: Schema.String,
		entries: Schema.Array(Schema.String),
		lastAuthor: Schema.String,
		lastNoteLen: Schema.Int,
	}),
	initial: { title: "Untitled", entries: [], lastAuthor: "", lastNoteLen: 0 },
	commands: [RenameNotebook, AppendStampedEntry],
	keyOf: (c) => c.notebookId,
	decide: {
		RenameNotebook: (_s, c) =>
			c.title.trim().length === 0 ? new TitleBlank() : [new NotebookRenamed({ title: c.title.trim() })],
		AppendStampedEntry: (_s, c) =>
			Effect.gen(function* () {
				const call = yield* CurrentThingCall;
				const texts = yield* DomainTexts;
				const note = yield* texts.read("notes");
				// Yield asynchronously so concurrent callers genuinely overlap and hit OCC retry!
				yield* Effect.promise(() => new Promise<void>((r) => setTimeout(r, 8)));
				const caller = call.caller as { readonly kind: string; readonly person?: string };
				const author = caller.kind === "person" ? `person:${caller.person}` : caller.kind;
				return [new EntryAppended({ text: c.text, author, noteLen: note.text.length })];
			}).pipe(Effect.orDie),
	},
	evolve: {
		NotebookRenamed: (s, e) => ({ ...s, title: e.title }),
		EntryAppended: (s, e) => ({
			...s,
			entries: [...s.entries, e.text],
			lastAuthor: e.author,
			lastNoteLen: e.noteLen,
		}),
	},
	reply: {
		RenameNotebook: (s) => ({ title: s.title }),
		AppendStampedEntry: (s) => ({ count: s.entries.length }),
	},
}) {}

class NotebookView extends View("LabNotebookView", {
	from: [NotebookAgg],
	key: NotebookAgg,
	state: Schema.Struct({
		title: Schema.String,
		entries: Schema.Array(Schema.String),
		lastAuthor: Schema.String,
		lastNoteLen: Schema.Int,
	}),
	initial: { title: "Untitled", entries: [], lastAuthor: "", lastNoteLen: 0 },
	evolve: {
		NotebookRenamed: (v, e) => ({ ...v, title: e.title }),
		EntryAppended: (v, e) => ({
			...v,
			entries: [...v.entries, e.text],
			lastAuthor: e.author,
			lastNoteLen: e.noteLen,
		}),
	},
}) {}

const NotebookInputSchema = Schema.Struct({
	title: Schema.optional(Schema.String),
	notes: Schema.optional(Schema.String),
});

const LabNotebook = defineDomainThing(labPlugin, {
	name: "lab-notebook",
	aggregate: NotebookAgg,
	idField: "notebookId",
	input: NotebookInputSchema,
	initialEvents: (_id, input) => [new NotebookRenamed({ title: input.title ?? "Untitled" })],
	views: { summary: NotebookView },
	events: {
		entryAppended: {
			schema: EntryAppended,
			tick: "read",
		},
	},
	ticks: {
		read: { label: msg("read"), atLeast: viewer },
		edit: { label: msg("edit"), atLeast: editor },
	},
	texts: {
		notes: {
			maxLength: 80,
			readTick: "read",
			writeTick: "edit",
			initialFromInput: (input: typeof NotebookInputSchema.Type) => input.notes ?? "",
		},
	},
});

const labServer = defineFacet((host, self) => {
	serveDomainThing(host, self, LabNotebook, {
		rowFacts: ({ views }) => ({
			attention: views.summary.entries.length >= 1 ? "working" : "none",
		}),
	});
});

const labWorker = defineFacet((_host, self) => {
	domainThingTools(self, LabNotebook);
	registerDomainThingHarness(self, LabNotebook, {
		part: (things) => ({
			description: "Lab notebook harness",
			ready: () =>
				Effect.gen(function* () {
					// Prove CurrentHarnessCtx.chord reaches the real server!
					yield* CurrentHarnessCtx.chord(async (ctx) => {
						assert.ok(ctx !== undefined);
					});
				}),
			prompt: things.map((t) => ({
				key: "lab-notebook",
				render: async () => `${t.can("read")}:${t.readView("summary").title}`,
			})),
		}),
	});
});

describe("Real SQLite kindServer + Multi-Host Worker/Client Integration", () => {
	it("enforces permissions, OCC retries, collab texts, rowFacts, push events, live reload, and worker tools", async () => {
		const n = await kindServer(
			{ name: "igouss.lab-notebook", root: ".", server: labServer },
			LabNotebook.kind,
			BACKGROUND_CONTEXT,
			[{ name: "igouss.effect-ui-devtools", facet: devtoolsServer }],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b01" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});

		try {
			const ws = await n.workspace(session);
			const nbId = await n.thingIn(ws, "Notebook One", { title: "Alpha", notes: "Initial lab notes" });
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
			await n.role(ws, nbId, { kind: "person", person: sam.person }, "viewer");

			// 1. Role grants & live revocation on a held reference
			const samGranted = await n.granted(sam, ws, nbId);
			assert.equal(samGranted.includes("summary"), true);
			assert.equal(samGranted.includes("renameNotebook"), false);

			await n.holding(sam, ws, nbId, async (samRef, ctx) => {
				await n.role(ws, nbId, { kind: "person", person: sam.person }, "none");
				await until(samRef.state, (state) => state.kind === "failed" && state.cause.kind === "denied", ctx);
			});

			// 2. Domain rejection & collaborative text semantics (maxLength, 3-way base merge, edit)
			interface NotebookSummaryValue {
				readonly title: string;
				readonly entries: ReadonlyArray<string>;
				readonly lastAuthor: string;
				readonly lastNoteLen: number;
			}
			interface NotebookOutcome {
				readonly _tag: "Accepted" | "Rejected";
				readonly version: number;
				readonly reply: { readonly title?: string };
				readonly rejection?: { readonly _tag: string };
			}
			interface NotebookLeoRef {
				readonly renameNotebook: (a: { readonly title: string }, c: unknown) => Promise<NotebookOutcome>;
				readonly appendStampedEntry: (a: { readonly text: string }, c: unknown) => Promise<NotebookOutcome>;
				readonly notesReadText: (a: Record<string, never>, c: unknown) => Promise<{ readonly text: string }>;
				readonly notesWriteText: (
					a: { readonly text: string; readonly base?: string },
					c: unknown,
				) => Promise<{ readonly text: string }>;
				readonly notesEditText: (
					a: { readonly edits: ReadonlyArray<{ readonly old: string; readonly new: string }> },
					c: unknown,
				) => Promise<{ readonly text: string }>;
				readonly entryAppended: {
					readonly on: (
						cb: (e: { readonly value: { readonly text: string } }) => void,
						c: unknown,
					) => Promise<{ readonly stop: () => Promise<void> }>;
				};
				readonly summary: Parameters<typeof until<NotebookSummaryValue>>[0];
			}
			await n.holding(leo, ws, nbId, async (rawLeoRef, ctx) => {
				const leoRef = rawLeoRef as unknown as NotebookLeoRef;
				const rejected = await leoRef.renameNotebook({ title: "   " }, ctx);
				assert.equal(rejected._tag, "Rejected");
				assert.equal(rejected.rejection?._tag, "TitleBlank");

				const initialText = await leoRef.notesReadText({}, ctx);
				assert.equal(initialText.text, "Initial lab notes");

				// maxLength (80) refusal
				await refused(leoRef.notesWriteText({ text: "x".repeat(90) }, ctx), "invalid");

				// Edit + 3-way base merge
				const edited = await leoRef.notesEditText({ edits: [{ old: "Initial", new: "Updated" }] }, ctx);
				assert.equal(edited.text, "Updated lab notes");
				const merged = await leoRef.notesWriteText({ text: "Updated lab notes!", base: "Updated lab notes" }, ctx);
				assert.equal(merged.text, "Updated lab notes!");

				// 3. Subscribe to real Chord push event channel before OCC burst
				const pushed: Array<string> = [];
				const sub = await leoRef.entryAppended.on(({ value }) => {
					pushed.push(value.text);
				}, ctx);
				try {
					// 4. Fire 6 concurrent async effectful commands -> OCC retries must lose 0 updates!
					const outcomes = await Promise.all(
						Array.from({ length: 6 }, (_, i) => leoRef.appendStampedEntry({ text: `item-${i}` }, ctx)),
					);
					const versions = outcomes.map((o) => o.version).sort((a, b) => a - b);
					assert.deepEqual(versions, [2, 3, 4, 5, 6, 7]);
					const summary = await until(leoRef.summary, (v) => v.entries.length === 6, ctx);
					assert.equal(summary.entries.length, 6);
					assert.equal(summary.lastAuthor, `person:${leo.person}`);
					assert.equal(summary.lastNoteLen, "Updated lab notes!".length);

					// Confirm all 6 events arrived on the real Chord event member
					for (let i = 0; i < 40 && pushed.length < 6; i += 1) {
						await new Promise<void>((r) => setTimeout(r, 10));
					}
					assert.equal(pushed.length, 6);
				} finally {
					await sub.stop();
				}

				// 5. Verify rowFacts published `attention: "working"` into real SQLite `things` table
				const worldRows = n.world as unknown as {
					readonly rows: (
						table: string,
					) => ReadonlyArray<{ readonly id?: string; readonly thing?: string; readonly attention?: unknown }>;
				};
				let attention: unknown;
				for (let i = 0; i < 60; i += 1) {
					const found = worldRows.rows("things").find((r) => r.id === nbId || r.thing === nbId);
					attention = found?.attention;
					if (attention === "working") break;
					await new Promise<void>((r) => setTimeout(r, 10));
				}
				assert.equal(attention, "working");

				// 6. Hot-reload server facet while client holds the Thing -> state survives!
				await n.reload();
				const afterReload = await leoRef.renameNotebook({ title: "Beta" }, ctx);
				assert.equal(afterReload._tag, "Accepted");
				assert.equal(afterReload.version, 8);
				assert.equal(afterReload.reply.title, "Beta");
			});

			// 7. Connect real worker Host over memoryLinkPair and run domainThingTools + DevTools tools + harness!
			await workerHost.load(
				[
					{
						name: "pi.harness",
						facet: defineFacet((h) => {
							h.serve(KindTools, { compose: (table) => table.flatMap((i) => i.value) as never });
							h.serve(ThingHarnessParts, { compose: (table) => table.flatMap((i) => i.value) as never });
						}),
					},
					{ name: "igouss.lab-notebook", facet: labWorker },
					{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
				],
				BACKGROUND_CONTEXT,
			);
			const [up, down] = memoryLinkPair();
			workerHost.connect(up, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
			n.host.accept(down, { principal: { kind: "worker", session }, trusted: true }, BACKGROUND_CONTEXT);

			const ktReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
			const hpReg = await workerHost.registry(ThingHarnessParts, BACKGROUND_CONTEXT);
			const wCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);
			const here = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
			const nbRef = await workerHost.get(LabNotebook.contract, { workspace: ws, thing: nbId }, BACKGROUND_CONTEXT);

			try {
				const ktEntries = ktReg.value as unknown as ReadonlyArray<{
					readonly kind: string;
					readonly tools: (s: unknown) => Parameters<typeof runTool>[0]["tools"];
				}>;
				const nbKt = ktEntries.find((e) => e.kind === LabNotebook.kind.name)!;
				const dtKt = ktEntries.find((e) => e.kind === EffectUiInspector.name)!;
				const nbPart = { tools: nbKt.tools({ here, agent: undefined, given: async () => undefined }) };
				const dtPart = { tools: dtKt.tools({ here, agent: undefined, given: async () => undefined }) };

				assert.deepEqual(toolNames(nbPart), [
					"append-stamped-entry",
					"edit-notes",
					"get-summary",
					"read-notes",
					"rename-notebook",
					"write-notes",
				]);
				assert.equal(toolNames(dtPart).length, 13);

				// Omit `thing` arg -> proves real `inEffectAt` resolution against SQLite!
				const summaryJson = JSON.parse(await runTool(nbPart, "get-summary", {}, wCtx));
				assert.equal(summaryJson.title, "Beta");
				assert.equal(summaryJson.entries.length, 6);

				const editedJson = JSON.parse(
					await runTool(nbPart, "edit-notes", { edits: [{ old: "Updated", new: "Worker" }] }, wCtx),
				);
				assert.equal(editedJson.text, "Worker lab notes!");

				// Execute DevTools `defineEffectTool` (`list-sessions`) over real `withChordHost`!
				const sessionsJson = JSON.parse(await runTool(dtPart, "list-sessions", {}, wCtx));
				assert.deepEqual(sessionsJson, []);

				// Verify `registerDomainThingHarness` (`CurrentHarnessCtx.chord` + `readView`)
				const hpEntries = hpReg.value as unknown as ReadonlyArray<{
					readonly kind: string;
					readonly part: (
						things: ReadonlyArray<Record<string, unknown>>,
						session: Record<string, unknown>,
					) => {
						readonly ready?: (ctx: unknown) => Promise<void>;
						readonly prompt?: ReadonlyArray<{ readonly render: () => Promise<string> }>;
					};
				}>;
				const hEntry = hpEntries.find((e) => e.kind === LabNotebook.kind.name)!;
				const builtHarness = hEntry.part(
					[
						{
							thing: nbId,
							workspace: ws,
							depth: 0,
							kind: LabNotebook.kind.name,
							implements: "",
							granted: nbRef.granted,
							ref: nbRef,
						},
					],
					{ here, agent: undefined as never, given: async () => undefined },
				);
				await builtHarness.ready?.(wCtx);
				const promptOut = await builtHarness.prompt?.[0]?.render();
				assert.equal(promptOut, "true:Beta");
			} finally {
				nbRef.release();
				here.release();
			}
		} finally {
			await workerHost.close(BACKGROUND_CONTEXT);
			await n.close();
		}
	});
});
