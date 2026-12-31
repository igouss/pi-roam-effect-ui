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

const defaultReport = (report: MessagesReport): void => {
	if (report.kind === "failed") {
		reportError(`igouss.effect-ui i18n (${report.namespace}:${report.key})`, report.error);
	}
};

const preferredLanguages = (): readonly string[] => {
	if (typeof globalThis.navigator !== "undefined" && Array.isArray(globalThis.navigator.languages)) {
		return globalThis.navigator.languages;
	}
	return ["en"];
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
	makeServiceAtomSubscription(
		"pi.i18n/language",
		Effect.map(PiI18n, (i18n) => i18n.languageAtom),
		onLanguage,
		keyOrOptions,
	);

export class PiI18n extends Context.Service<PiI18n, PiI18nService>()("igouss.effect-ui/PiI18n") {
	static readonly language: Effect.Effect<Language | undefined, never, PiI18n> = Effect.flatMap(
		PiI18n,
		(i18n) => i18n.languageEffect,
	);

	static render(data: MessageData): Effect.Effect<string, never, PiI18n> {
		return Effect.flatMap(PiI18n, (i18n) => i18n.renderEffect(data));
	}

	static translator<N extends string, M>(catalog: Messages<N, M>): Effect.Effect<Translator<N, M>, never, PiI18n> {
		return Effect.flatMap(PiI18n, (i18n) => i18n.translatorEffect(catalog));
	}

	static readonly onLanguageChange = onPiLanguageChange;
}

type PiI18nLifecycle =
	| { readonly _tag: "Active"; readonly follower: LanguageFollower | undefined }
	| { readonly _tag: "Disposed" };

function readInitialLanguage(host: Parameters<typeof hostLanguage>[0]): Language | undefined {
	try {
		return hostLanguage(host).read();
	} catch {
		return undefined;
	}
}

/**
 * Acquires a `Scope`-managed `PiI18nService` following Pi Roam's active language
 * on `PiHost`. Startup runs in a short-lived `Effect.forkScoped` fiber that
 * attaches `follower.stop()` directly to the parent `Scope` and exits immediately
 * (**0 parked `Effect.never` fibers**).
 */
export const makePiI18n = (
	options?: PiI18nOptions,
): Effect.Effect<PiI18nService, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const host = yield* PiHost;
		const registry = yield* AtomRegistry.AtomRegistry;
		const tierScope = yield* Effect.scope;
		const onReport = options?.onReport ?? defaultReport;
		const initialLanguage = readInitialLanguage(host as unknown as Parameters<typeof hostLanguage>[0]);

		const languageAtom = PiLanguageAtom;
		const languageShared = PiLanguageShared;
		const unmount = registry.mount(languageAtom);
		registry.set(languageAtom, initialLanguage);
		const lifecycleRef = makeState<PiI18nLifecycle>({ _tag: "Active", follower: undefined });

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const prev = modifyState(lifecycleRef, (state): readonly [PiI18nLifecycle, PiI18nLifecycle] => [
					state,
					{ _tag: "Disposed" },
				]);
				if (prev._tag !== "Active") return;
				prev.follower?.stop();
				unmount();
			}),
		);

		const onLanguageChange = (): void => {
			const state = getState(lifecycleRef);
			if (state._tag === "Active") {
				state.follower?.setDevice(preferredLanguages());
			}
		};
		yield* Effect.acquireRelease(
			Effect.sync(() => {
				if (typeof globalThis.addEventListener === "function") {
					globalThis.addEventListener("languagechange", onLanguageChange);
				}
			}),
			() =>
				Effect.sync(() => {
					if (typeof globalThis.removeEventListener === "function") {
						globalThis.removeEventListener("languagechange", onLanguageChange);
					}
				}),
		);

		yield* Effect.tryPromise({
			try: (signal) =>
				followActiveLanguage(
					host,
					options?.preferred ?? preferredLanguages(),
					(next) => {
						if (getState(lifecycleRef)._tag === "Active") {
							registry.set(languageAtom, next);
						}
					},
					onReport,
					withAbortSignal(signal, BACKGROUND_CONTEXT),
				),
			catch: () => undefined,
		}).pipe(
			Effect.flatMap((started) =>
				Effect.gen(function* () {
					if (started === undefined) return;
					const attached = modifyState(lifecycleRef, (state): readonly [boolean, PiI18nLifecycle] =>
						state._tag === "Active" ? [true, { _tag: "Active", follower: started }] : [false, state],
					);
					if (!attached) {
						started.stop();
						return;
					}
					yield* Scope.addFinalizer(
						tierScope,
						Effect.sync(() => started.stop()),
					);
				}),
			),
			Effect.catch(() => Effect.void),
			Effect.forkScoped,
		);

		const getLanguage = () => registry.get(languageAtom);
		const render = (data: MessageData) => {
			const current = registry.get(languageAtom);
			return current !== undefined ? renderMessage(data, current) : data.key;
		};
		const translator = <N extends string, M>(catalog: Messages<N, M>) =>
			catalog.reading(() => registry.get(languageAtom));

		return {
			languageAtom,
			languageShared,
			language: getLanguage,
			languageEffect: Effect.sync(getLanguage),
			render,
			renderEffect: (data) => Effect.sync(() => render(data)),
			translator,
			translatorEffect: (catalog) => Effect.sync(() => translator(catalog)),
		};
	});

/** Live `Scope`-managed `PiI18n` layer over `PiHost` and `AtomRegistry`. */
export const PiI18nLive = (options?: PiI18nOptions): Layer.Layer<PiI18n, never, PiHost | AtomRegistry.AtomRegistry> =>
	Layer.effect(PiI18n, makePiI18n(options));

/**
 * Acquires a static `Scope`-managed `PiI18nService` for tests and headless environments.
 */
export const makeStaticPiI18n = (
	initialLanguage: Language | string = "en",
): Effect.Effect<PiI18nService, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry;
		const current: Language =
			typeof initialLanguage === "string"
				? createLanguage(initialLanguage, EMPTY_TRANSLATIONS, () => {})
				: initialLanguage;

		const languageAtom = PiLanguageAtom;
		const languageShared = PiLanguageShared;
		const unmount = registry.mount(languageAtom);
		registry.set(languageAtom, current);

		yield* Effect.addFinalizer(() => Effect.sync(unmount));

		const getLanguage = () => registry.get(languageAtom);
		const render = (data: MessageData) => {
			const lang = registry.get(languageAtom);
			return lang !== undefined ? renderMessage(data, lang) : data.key;
		};
		const translator = <N extends string, M>(catalog: Messages<N, M>) =>
			catalog.reading(() => registry.get(languageAtom));

		return {
			languageAtom,
			languageShared,
			language: getLanguage,
			languageEffect: Effect.sync(getLanguage),
			render,
			renderEffect: (data) => Effect.sync(() => render(data)),
			translator,
			translatorEffect: (catalog) => Effect.sync(() => translator(catalog)),
		};
	});

/** Static `Scope`-managed `PiI18n` layer over `AtomRegistry`. */
export const PiI18nStaticLayer = (
	initialLanguage: Language | string = "en",
): Layer.Layer<PiI18n, never, AtomRegistry.AtomRegistry> => Layer.effect(PiI18n, makeStaticPiI18n(initialLanguage));

export const PiI18nLayer = (service: PiI18nService): Layer.Layer<PiI18n> => Layer.succeed(PiI18n, service);
