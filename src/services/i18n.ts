// Reactive Pi Roam i18n service wrapping `followActiveLanguage` and
// `renderMessage` (FR-6.4).
// Zero implicit state: active language lives in `AtomRegistry`, follower lifecycle in `Ref`.

import {
	BACKGROUND_CONTEXT,
	createLanguage,
	followActiveLanguage,
	hostLanguage,
	type Language,
	type LanguageFollower,
	type MessageData,
	type Messages,
	type MessagesReport,
	renderMessage,
	reportError,
	type TranslationIndex,
	type Translator,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Scope from "effect/Scope";
import type * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState } from "../state.ts";
import { PiHost } from "./host.ts";
import { makeServiceAtomSubscription, type SubscriptionStreamOptions } from "./sub.ts";

const EMPTY_TRANSLATIONS: TranslationIndex = {
	catalogs: new Map(),
	own: new Map(),
	locales: [],
};

export interface PiI18nOptions {
	readonly preferred?: readonly string[] | undefined;
	readonly onReport?: ((report: MessagesReport) => void) | undefined;
}

export interface PiI18nService {
	readonly languageAtom: Atom.Atom<Language | undefined>;
	readonly languageShared: UiAtom.Shared<"pi.i18n/language", Language | undefined>;
	readonly language: () => Language | undefined;
	readonly languageEffect: Effect.Effect<Language | undefined>;
	readonly render: (data: MessageData) => string;
	readonly renderEffect: (data: MessageData) => Effect.Effect<string>;
	readonly translator: <N extends string, M>(catalog: Messages<N, M>) => Translator<N, M>;
	readonly translatorEffect: <N extends string, M>(catalog: Messages<N, M>) => Effect.Effect<Translator<N, M>>;
}

/** Static top-level Atom read from each tier's shared `AtomRegistry`. */
export const PiLanguageAtom: Atom.Writable<Language | undefined> = Atom.make<Language | undefined>(undefined).pipe(
	Atom.keepAlive,
);

/** Static top-level `UiAtom.Shared` key usable directly in `Html.component({ reads })`. */
export const PiLanguageShared: UiAtom.Shared<"pi.i18n/language", Language | undefined> = UiAtom.share(PiLanguageAtom, {
	name: "pi.i18n/language",
});

/** Effect UI `Subscription` observing changes to the active Pi Roam language. */
export const onPiLanguageChange = <Msg>(
	onLanguage: (language: Language | undefined) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiI18n | AtomRegistry.AtomRegistry> =>
	{
	// TODO
};

export class PiI18n extends Context.Service<PiI18n, PiI18nService>()("igouss.effect-ui/PiI18n") {
	static readonly language: Effect.Effect<Language | undefined, never, PiI18n> = Effect.flatMap(
		PiI18n,
		(i18n) => i18n.languageEffect,
	);

	static render(data: MessageData): Effect.Effect<string, never, PiI18n> {
		// TODO
	}

	static translator<N extends string, M>(catalog: Messages<N, M>): Effect.Effect<Translator<N, M>, never, PiI18n> {
		// TODO
	}

	static readonly onLanguageChange = onPiLanguageChange;
}

type PiI18nLifecycle =
	| { readonly _tag: "Active"; readonly follower: LanguageFollower | undefined }
	| { readonly _tag: "Disposed" };

/**
 * Acquires a `Scope`-managed `PiI18nService` following Pi Roam's active language
 * on `PiHost`. Startup runs in a short-lived `Effect.forkScoped` fiber that
 * attaches `follower.stop()` directly to the parent `Scope` and exits immediately
 * (**0 parked `Effect.never` fibers**).
 */
export const makePiI18n = (
	options?: PiI18nOptions,
): Effect.Effect<PiI18nService, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =>
	{
	// TODO
};

/** Live `Scope`-managed `PiI18n` layer over `PiHost` and `AtomRegistry`. */
export const PiI18nLive = (options?: PiI18nOptions): Layer.Layer<PiI18n, never, PiHost | AtomRegistry.AtomRegistry> =>
	{
	// TODO
};

/**
 * Acquires a static `Scope`-managed `PiI18nService` for tests and headless environments.
 */
export const makeStaticPiI18n = (
	initialLanguage: Language | string = "en",
): Effect.Effect<PiI18nService, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	{
	// TODO
};

/** Static `Scope`-managed `PiI18n` layer over `AtomRegistry`. */
export const PiI18nStaticLayer = (
	initialLanguage: Language | string = "en",
): Layer.Layer<PiI18n, never, AtomRegistry.AtomRegistry> => {
	// TODO
};

export const PiI18nLayer = (service: PiI18nService): Layer.Layer<PiI18n> => {
	// TODO
};
