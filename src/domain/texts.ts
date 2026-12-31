// Collaborative shared text (`plugin.text` / `TextMembers`) compiler helpers
// for `defineDomainThing` and the `DomainTexts` ambient Effect service.

import {
	arr,
	int,
	method,
	obj,
	opt,
	type Schema as PiSchema,
	type Plugin,
	str,
	type TextAnchor,
	type TextMembers,
	type TextQuote,
	TextReplacement,
	type TextWritten,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { ChordCommandError } from "../errors.ts";
import type { AnyDomainThing, DomainTextNameOf } from "./types.ts";

/** Per-text declaration passed inside `defineDomainThing({ texts: { ... } })`. */
export interface DomainTextSpec<TTick extends string = string, Input = unknown> {
	readonly readTick?: TTick | undefined;
	readonly writeTick?: TTick | undefined;
	readonly maxLength?: number | undefined;
	readonly check?: ((text: string) => void) | undefined;
	readonly initialFromInput?: ((input: Input) => string | undefined) | undefined;
	/** Auto-expose `<short>ReadText`, `<short>WriteText`, `<short>EditText` methods (default: true). */
	readonly methods?: boolean | undefined;
}

/** Compiled collaborative text descriptor stored on `DomainThing.texts`. */
export interface CompiledDomainTextSpec<TTick extends string = string> {
	readonly short: string;
	readonly members: TextMembers<string>;
	readonly readTick: TTick;
	readonly writeTick: TTick;
	readonly maxLength?: number | undefined;
	readonly check?: ((text: string) => void) | undefined;
	// biome-ignore lint/suspicious/noExplicitAny: contravariant input hook erased on AnyDomainThing
	readonly initialFromInput?: ((input: any) => string | undefined) | undefined;
	readonly exposeMethods: boolean;
	readonly readMethodName: string;
	readonly writeMethodName: string;
	readonly editMethodName: string;
}

export interface DomainTextsService<TShort extends string = string> {
	readonly read: (short: TShort) => Effect.Effect<TextWritten, ChordCommandError>;
	readonly setText: (
		short: TShort,
		text: string,
		options?: { readonly base?: string | undefined },
	) => Effect.Effect<TextWritten, ChordCommandError>;
	readonly replace: (
		short: TShort,
		edits: ReadonlyArray<{ readonly old: string; readonly new: string }>,
	) => Effect.Effect<TextWritten, ChordCommandError>;
	readonly quote: (short: TShort, anchors: ReadonlyArray<TextAnchor>) => Effect.Effect<TextQuote[], ChordCommandError>;
}

/**
 * Ambient Effect service giving effectful `decide` handlers direct access to
 * a Thing's collaborative `ThingText` handles (`read`, `setText`, `replace`, `quote`).
 */
export class DomainTexts extends Context.Service<DomainTexts, DomainTextsService<string>>()(
	"igouss.effect-ui/DomainTexts",
) {
	/** Narrows `DomainTexts` to a known union of collaborative text short names. */
	static typed<TShort extends string = string>(): Effect.Effect<DomainTextsService<TShort>, never, DomainTexts> {
		// TODO
	}

	/** Narrows `DomainTexts` to the collaborative text short names declared on `domainThing`. */
	static forThing<DT extends AnyDomainThing>(
		_thing: DT,
	): Effect.Effect<DomainTextsService<DomainTextNameOf<DT>>, never, DomainTexts> {
		// TODO
	}

	static read(short: string): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		// TODO
	}

	static setText(
		short: string,
		text: string,
		options?: { readonly base?: string | undefined },
	): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		// TODO
	}

	static replace(
		short: string,
		edits: ReadonlyArray<{ readonly old: string; readonly new: string }>,
	): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		// TODO
	}

	static quote(
		short: string,
		anchors: ReadonlyArray<TextAnchor>,
	): Effect.Effect<TextQuote[], ChordCommandError, DomainTexts> {
		// TODO
	}
}

/**
 * `@alchemy.run/domain` command middleware declaring that `decide` and
 * `transitions` may read `DomainTexts` without casts.
 */
export class DomainTextsMiddleware extends RpcMiddleware.Service<DomainTextsMiddleware, { provides: DomainTexts }>()(
	"igouss.effect-ui/DomainTextsMiddleware",
) {}

export interface CompiledTextsBundle<TTick extends string> {
	readonly compiledTexts: Record<string, CompiledDomainTextSpec<TTick>>;
	readonly stateMembers: Record<string, PiSchema>;
	readonly methodMembers: Record<string, ReturnType<typeof method>>;
	readonly eventMembers: Record<string, PiSchema>;
}

/**
 * Compiles `config.texts` into Chord `TextMembers` plus optional programmatic
 * `<short>ReadText`, `<short>WriteText`, and `<short>EditText` RPC methods.
 */
export function compileDomainTexts<TTick extends string, Input>(
	// biome-ignore lint/suspicious/noExplicitAny: accepts any Pi Roam plugin instance regardless of name literal
	plugin: Plugin<any>,
	specs: Record<string, DomainTextSpec<TTick, Input>> | undefined,
	defaultReadTick: TTick,
	defaultWriteTick: TTick,
	grantMember: (tick: TTick, memberName: string) => void,
): CompiledTextsBundle<TTick> {
	// TODO
}
