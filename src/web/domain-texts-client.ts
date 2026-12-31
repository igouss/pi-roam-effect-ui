// Client-side Effect UI `Query.StreamService` and `Command.Service` generators
// for collaborative `ThingText` members declared on a `DomainThing` via
// `defineDomainThing({ texts: { ... } })`.
// Zero `@alchemy.run/domain/*` runtime imports so Chord's web bundle stays slim.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { PiChord } from "../chord.ts";
import type { CompiledDomainTextSpec, DomainTextSpec } from "../domain/texts.ts";
import type { AnyDomainThing, DomainThing } from "../domain/types.ts";
import {
	type ChordCommandError,
	ChordCommandErrorSchema,
	ChordFailedError,
	type ChordQueryError,
	ChordQueryErrorSchema,
} from "../errors.ts";

export interface DomainTextSnapshot<TTick extends string = string> {
	readonly counter: number;
	readonly text: string;
	readonly can: Readonly<Record<TTick, boolean>>;
}

export interface DomainTextWritten {
	readonly counter: number;
	readonly text: string;
}

export interface DomainTextReplacement {
	readonly old: string;
	readonly new: string;
}

type DomainTextArgsSchema = Schema.Struct<{
	readonly workspace: typeof Schema.String;
	readonly thing: typeof Schema.String;
}>;

const DomainTextWrittenSchema = Schema.Struct({
	counter: Schema.Int,
	text: Schema.String,
});

const DomainTextReplacementSchema = Schema.Struct({
	old: Schema.String,
	new: Schema.String,
});

const DomainTextSnapshotSchema = Schema.Struct({
	counter: Schema.Int,
	text: Schema.String,
	can: Schema.Record(Schema.String, Schema.Boolean),
});

export interface DomainTextQueryServiceId<K extends string> {
	readonly "~pi-roam/DomainTextQuery": K;
}

export interface DomainTextWriteServiceId<K extends string> {
	readonly "~pi-roam/DomainTextWrite": K;
}

export interface DomainTextEditServiceId<K extends string> {
	readonly "~pi-roam/DomainTextEdit": K;
}

export type DomainThingTextClient<K extends string, TTick extends string = string> = {
	readonly Query: Query.StreamService<
		DomainTextQueryServiceId<K>,
		string,
		DomainTextArgsSchema,
		Schema.Codec<DomainTextSnapshot<TTick>, unknown>,
		typeof ChordQueryErrorSchema
	>;
	readonly Write: Command.Service<
		DomainTextWriteServiceId<K>,
		string,
		{
			readonly workspace: string;
			readonly thing: string;
			readonly text: string;
			readonly base?: string | undefined;
		},
		typeof DomainTextWrittenSchema,
		false,
		typeof ChordCommandErrorSchema,
		"workspace" | "thing"
	>;
	readonly Edit: Command.Service<
		DomainTextEditServiceId<K>,
		string,
		{
			readonly workspace: string;
			readonly thing: string;
			readonly edits: ReadonlyArray<DomainTextReplacement>;
		},
		typeof DomainTextWrittenSchema,
		false,
		typeof ChordCommandErrorSchema,
		"workspace" | "thing"
	>;
};

export type DomainThingTextExposedKeys<TTexts extends Record<string, DomainTextSpec<string, unknown>>> = {
	readonly [K in keyof TTexts & string]: TTexts[K] extends { readonly methods: false } ? never : K;
}[keyof TTexts & string];

export type DomainThingTextsMap<
	TTexts extends Record<string, DomainTextSpec<string, unknown>>,
	TTick extends string = string,
> = {
	readonly [K in keyof TTexts & string as TTexts[K] extends { readonly methods: false }
		? never
		: K]: DomainThingTextClient<K, TTick>;
};

export type DomainThingTextProvidedServices<TTexts extends Record<string, DomainTextSpec<string, unknown>>> =
	| DomainTextQueryServiceId<DomainThingTextExposedKeys<TTexts>>
	| DomainTextWriteServiceId<DomainThingTextExposedKeys<TTexts>>
	| DomainTextEditServiceId<DomainThingTextExposedKeys<TTexts>>;

interface BuiltTextQueryEntry {
	readonly service: Query.StreamService<
		unknown,
		string,
		DomainTextArgsSchema,
		Schema.Top,
		typeof ChordQueryErrorSchema
	>;
	readonly layer: Layer.Layer<unknown, never, PiChord>;
}

const CANONICAL_TEXT_QUERIES = new WeakMap<AnyDomainThing, ReadonlyMap<string, BuiltTextQueryEntry>>();

function toQueryError(error: ChordCommandError): ChordQueryError {
	if (error._tag === "ChordInvalidParamsError" || error._tag === "ChordRefusedError") {
		return new ChordFailedError({
			code: error._tag === "ChordInvalidParamsError" ? "invalid" : error.code,
			message: error.message,
			retryable: false,
		});
	}
	return error;
}

function applyOptimisticReplacements(text: string, edits: ReadonlyArray<DomainTextReplacement>): string | undefined {
	let next = text;
	for (const edit of edits) {
		const idx = next.indexOf(edit.old);
		if (idx === -1 || next.indexOf(edit.old, idx + 1) !== -1) {
			return undefined;
		}
		next = next.slice(0, idx) + edit.new + next.slice(idx + edit.old.length);
	}
	return next;
}

function makeDomainTextQuery(domainThing: AnyDomainThing, spec: CompiledDomainTextSpec): BuiltTextQueryEntry {
	const serviceName = `${domainThing.plugin.name}/${domainThing.name}/text/${spec.short}`;

	class DomainTextQuery extends Query.StreamService<DomainTextQuery>()(serviceName, {
		args: {
			workspace: Schema.String,
			thing: Schema.String,
		},
		success: DomainTextSnapshotSchema,
		error: ChordQueryErrorSchema,
		idleTimeToLive: "30 seconds",
	} as never) {}

	const layer = DomainTextQuery.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return (args: { readonly workspace: string; readonly thing: string }) =>
				chord
					.watch(
						domainThing.contract,
						{
							workspace: args.workspace as WorkspaceId,
							thing: args.thing as ThingId,
						} as never,
						[spec.short],
						{ ticks: domainThing.tickNames },
					)
					.pipe(
						Stream.mapEffect((snap) =>
							chord
								.call(
									domainThing.contract,
									{
										workspace: args.workspace as WorkspaceId,
										thing: args.thing as ThingId,
									} as never,
									{
										tick: spec.readTick as never,
										run: async (ref, ctx) => {
											const fn = (ref as Record<string, unknown>)[spec.readMethodName] as
												| ((a: Record<string, never>, c: typeof ctx) => Promise<DomainTextWritten>)
												| undefined;
											if (fn === undefined) {
												throw new Error(
													`Method "${spec.readMethodName}" not granted on "${spec.readTick}".`,
												);
											}
											return await fn({}, ctx);
										},
									},
								)
								.pipe(
									Effect.mapError(toQueryError),
									Effect.map((written) => ({
										counter: written.counter,
										text: written.text,
										can: snap.can,
									})),
								),
						),
					);
		}) as never,
	);

	return {
		service: DomainTextQuery as unknown as BuiltTextQueryEntry["service"],
		layer: layer as unknown as Layer.Layer<unknown, never, PiChord>,
	};
}

function getCanonicalTextQueries(domainThing: AnyDomainThing): ReadonlyMap<string, BuiltTextQueryEntry> {
	const existing = CANONICAL_TEXT_QUERIES.get(domainThing);
	if (existing !== undefined) return existing;
	const created = new Map<string, BuiltTextQueryEntry>();
	for (const rawSpec of Object.values(domainThing.texts ?? {})) {
		const spec = rawSpec as CompiledDomainTextSpec;
		if (!spec.exposeMethods) continue;
		created.set(spec.short, makeDomainTextQuery(domainThing, spec));
	}
	CANONICAL_TEXT_QUERIES.set(domainThing, created);
	return created;
}

/**
 * Builds typed `{ Query, Write, Edit }` clients and merged Layers for every
 * collaborative `ThingText` on `domainThing` with `exposeMethods === true`.
 */
export function buildDomainThingTexts(
	domainThing: AnyDomainThing,
	options?: {
		readonly mode?: Command.Mode | undefined;
		readonly hasOptimistic?: boolean | undefined;
	},
): {
	readonly texts: Record<string, DomainThingTextClient<string, string>>;
	readonly layers: ReadonlyArray<Layer.Layer<unknown, never, PiChord>>;
} {
	const texts: Record<string, DomainThingTextClient<string, string>> = {};
	const layers: Array<Layer.Layer<unknown, never, PiChord>> = [];
	const queriesByShort = getCanonicalTextQueries(domainThing);
	const mode: Command.Mode = options?.mode ?? "queue";
	const hasOptimistic = options?.hasOptimistic === true;

	for (const [short, qEntry] of queriesByShort) {
		const spec = domainThing.texts[short] as CompiledDomainTextSpec | undefined;
		if (spec === undefined) continue;

		const writeName = `${domainThing.plugin.name}/${domainThing.name}/text/${short}/write`;
		const editName = `${domainThing.plugin.name}/${domainThing.name}/text/${short}/edit`;

		class DomainTextWrite extends Command.Service<DomainTextWrite>()(writeName, {
			args: {
				workspace: Schema.String,
				thing: Schema.String,
				text: Schema.String,
				base: Schema.optional(Schema.String),
			},
			success: DomainTextWrittenSchema,
			error: ChordCommandErrorSchema,
			mode,
			...(mode !== "concurrent" ? { group: ["workspace", "thing"] as const } : {}),
			invalidates: (args: { readonly workspace: string; readonly thing: string }) => [
				qEntry.service.entry({ workspace: args.workspace, thing: args.thing }),
			],
			...(hasOptimistic
				? {
						optimistic: (args: {
							readonly workspace: string;
							readonly thing: string;
							readonly text: string;
							readonly base?: string | undefined;
						}) => {
							if (args.base !== undefined) return [];
							return [
								qEntry.service.patch({ workspace: args.workspace, thing: args.thing }, (snap: unknown) => {
									const current = snap as DomainTextSnapshot;
									return {
										...current,
										counter: current.counter + 1,
										text: args.text,
									};
								}) as unknown as Query.Patch,
							];
						},
					}
				: {}),
		} as never) {}

		class DomainTextEdit extends Command.Service<DomainTextEdit>()(editName, {
			args: {
				workspace: Schema.String,
				thing: Schema.String,
				edits: Schema.Array(DomainTextReplacementSchema),
			},
			success: DomainTextWrittenSchema,
			error: ChordCommandErrorSchema,
			mode,
			...(mode !== "concurrent" ? { group: ["workspace", "thing"] as const } : {}),
			invalidates: (args: { readonly workspace: string; readonly thing: string }) => [
				qEntry.service.entry({ workspace: args.workspace, thing: args.thing }),
			],
			...(hasOptimistic
				? {
						optimistic: (args: {
							readonly workspace: string;
							readonly thing: string;
							readonly edits: ReadonlyArray<DomainTextReplacement>;
						}) => [
							qEntry.service.patch({ workspace: args.workspace, thing: args.thing }, (snap: unknown) => {
								const current = snap as DomainTextSnapshot;
								const nextText = applyOptimisticReplacements(current.text, args.edits);
								if (nextText === undefined) return current;
								return {
									...current,
									counter: current.counter + 1,
									text: nextText,
								};
							}) as unknown as Query.Patch,
						],
					}
				: {}),
		} as never) {}

		const writeLayer = DomainTextWrite.toLayer(
			Effect.gen(function* () {
				const chord = yield* PiChord;
				return (args: {
					readonly workspace: string;
					readonly thing: string;
					readonly text: string;
					readonly base?: string | undefined;
				}) =>
					chord.call(
						domainThing.contract,
						{ workspace: args.workspace as WorkspaceId, thing: args.thing as ThingId } as never,
						{
							tick: spec.writeTick as never,
							run: async (ref, ctx) => {
								const fn = (ref as Record<string, unknown>)[spec.writeMethodName] as
									| ((
											a: { readonly text: string; readonly base?: string },
											c: typeof ctx,
									  ) => Promise<DomainTextWritten>)
									| undefined;
								if (fn === undefined) {
									throw new Error(`Method "${spec.writeMethodName}" not granted on "${spec.writeTick}".`);
								}
								return await fn(
									args.base !== undefined ? { text: args.text, base: args.base } : { text: args.text },
									ctx,
								);
							},
						},
					);
			}) as never,
		);

		const editLayer = DomainTextEdit.toLayer(
			Effect.gen(function* () {
				const chord = yield* PiChord;
				return (args: {
					readonly workspace: string;
					readonly thing: string;
					readonly edits: ReadonlyArray<DomainTextReplacement>;
				}) =>
					chord.call(
						domainThing.contract,
						{ workspace: args.workspace as WorkspaceId, thing: args.thing as ThingId } as never,
						{
							tick: spec.writeTick as never,
							run: async (ref, ctx) => {
								const fn = (ref as Record<string, unknown>)[spec.editMethodName] as
									| ((
											a: { readonly edits: ReadonlyArray<DomainTextReplacement> },
											c: typeof ctx,
									  ) => Promise<DomainTextWritten>)
									| undefined;
								if (fn === undefined) {
									throw new Error(`Method "${spec.editMethodName}" not granted on "${spec.writeTick}".`);
								}
								return await fn({ edits: args.edits }, ctx);
							},
						},
					);
			}) as never,
		);

		texts[short] = {
			Query: qEntry.service,
			Write: DomainTextWrite,
			Edit: DomainTextEdit,
		} as unknown as DomainThingTextClient<string, string>;
		layers.push(
			qEntry.layer,
			writeLayer as unknown as Layer.Layer<unknown, never, PiChord>,
			editLayer as unknown as Layer.Layer<unknown, never, PiChord>,
		);
	}

	return { texts, layers };
}

export type { DomainThing };
