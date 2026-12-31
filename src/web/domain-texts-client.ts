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
	// TODO
}

export type { DomainThing };
