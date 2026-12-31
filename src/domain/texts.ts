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
		return Effect.map(DomainTexts, (service) => service as unknown as DomainTextsService<TShort>);
	}

	/** Narrows `DomainTexts` to the collaborative text short names declared on `domainThing`. */
	static forThing<DT extends AnyDomainThing>(
		_thing: DT,
	): Effect.Effect<DomainTextsService<DomainTextNameOf<DT>>, never, DomainTexts> {
		return Effect.map(DomainTexts, (service) => service as unknown as DomainTextsService<DomainTextNameOf<DT>>);
	}

	static read(short: string): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		return Effect.flatMap(DomainTexts, (service) => service.read(short));
	}

	static setText(
		short: string,
		text: string,
		options?: { readonly base?: string | undefined },
	): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		return Effect.flatMap(DomainTexts, (service) => service.setText(short, text, options));
	}

	static replace(
		short: string,
		edits: ReadonlyArray<{ readonly old: string; readonly new: string }>,
	): Effect.Effect<TextWritten, ChordCommandError, DomainTexts> {
		return Effect.flatMap(DomainTexts, (service) => service.replace(short, edits));
	}

	static quote(
		short: string,
		anchors: ReadonlyArray<TextAnchor>,
	): Effect.Effect<TextQuote[], ChordCommandError, DomainTexts> {
		return Effect.flatMap(DomainTexts, (service) => service.quote(short, anchors));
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
	const compiledTexts: Record<string, CompiledDomainTextSpec<TTick>> = {};
	const stateMembers: Record<string, PiSchema> = {};
	const methodMembers: Record<string, ReturnType<typeof method>> = {};
	const eventMembers: Record<string, PiSchema> = {};

	if (specs === undefined) {
		return { compiledTexts, stateMembers, methodMembers, eventMembers };
	}

	const writtenResult = obj({ counter: int(), text: str() });
	const editsSchema = arr(TextReplacement, { min: 1, max: 100 });

	for (const [short, spec] of Object.entries(specs)) {
		const textMembers = plugin.text(short) as TextMembers<string>;
		const readTick = (spec.readTick ?? defaultReadTick) as TTick;
		const writeTick = (spec.writeTick ?? defaultWriteTick) as TTick;
		const exposeMethods = spec.methods !== false;
		const readMethodName = `${short}ReadText`;
		const writeMethodName = `${short}WriteText`;
		const editMethodName = `${short}EditText`;

		Object.assign(stateMembers, textMembers.state);
		Object.assign(methodMembers, textMembers.methods);
		Object.assign(eventMembers, textMembers.events);

		for (const memberName of textMembers.reads) {
			grantMember(readTick, memberName);
		}
		for (const memberName of textMembers.writes) {
			grantMember(writeTick, memberName);
		}

		if (exposeMethods) {
			methodMembers[readMethodName] = method(obj({}), writtenResult);
			methodMembers[writeMethodName] = method(
				obj({
					text: spec.maxLength !== undefined ? str({ max: spec.maxLength }) : str(),
					base: opt(str()),
				}),
				writtenResult,
			);
			methodMembers[editMethodName] = method(obj({ edits: editsSchema }), writtenResult);
			grantMember(readTick, readMethodName);
			grantMember(writeTick, writeMethodName);
			grantMember(writeTick, editMethodName);
		}

		compiledTexts[short] = {
			short,
			members: textMembers,
			readTick,
			writeTick,
			...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
			...(spec.check !== undefined ? { check: spec.check } : {}),
			...(spec.initialFromInput !== undefined ? { initialFromInput: spec.initialFromInput } : {}),
			exposeMethods,
			readMethodName,
			writeMethodName,
			editMethodName,
		};
	}

	return { compiledTexts, stateMembers, methodMembers, eventMembers };
}
