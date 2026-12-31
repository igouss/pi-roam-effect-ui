// Reactive Pi Roam i18n service wrapping `followActiveLanguage` and
// `renderMessage` (FR-6.4).
// Zero implicit state: active language lives in `AtomRegistry`, follower lifecycle in `Ref`.

import {
	BACKGROUND_CONTEXT,
	createLanguage,
	followActiveLanguage,
	type Host,
	hostLanguage,
	type Language,
	type LanguageFollower,
	type MessageData,
	type Messages,
	type MessagesReport,
	type PiRoamPrincipal,
	renderMessage,
	reportError,
	type TranslationIndex,
	type Translator,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState } from "../state.ts";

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

export interface PiI18nService {
	readonly languageAtom: Atom.Atom<Language | undefined>;
	readonly languageShared: UiAtom.Shared<"pi.i18n/language", Language | undefined>;
	readonly language: () => Language | undefined;
	readonly render: (data: MessageData) => string;
	readonly translator: <N extends string, M>(catalog: Messages<N, M>) => Translator<N, M>;
	readonly dispose: () => void;
}

export class PiI18n extends Context.Service<PiI18n, PiI18nService>()("igouss.effect-ui/PiI18n") {}

type I18nLifecycleState =
	| { readonly _tag: "Starting"; readonly controller: AbortController }
	| { readonly _tag: "Active"; readonly controller: AbortController; readonly follower: LanguageFollower }
	| { readonly _tag: "Disposed" };

/**
 * Creates a `PiI18nService` following Pi Roam's active language on `host` and
 * publishing updates directly into `registry`.
 */
export const createPiI18n = (
	host: Host<PiRoamPrincipal>,
	registry: AtomRegistry.AtomRegistry,
	options?: {
		readonly preferred?: readonly string[] | undefined;
		readonly onReport?: ((report: MessagesReport) => void) | undefined;
	},
): PiI18nService => {
	const onReport = options?.onReport ?? defaultReport;
	let initialLanguage: Language | undefined;
	try {
		initialLanguage = hostLanguage(host).read();
	} catch {
		initialLanguage = undefined;
	}

	const languageAtom = Atom.make<Language | undefined>(initialLanguage).pipe(Atom.keepAlive);
	const languageShared = UiAtom.share(languageAtom, { name: "pi.i18n/language" });
	const unmount = registry.mount(languageAtom);
	const controller = new AbortController();
	const lifecycleRef = makeState<I18nLifecycleState>({ _tag: "Starting", controller });

	const onLanguageChange = (): void => {
		const state = getState(lifecycleRef);
		if (state._tag === "Active") {
			state.follower.setDevice(preferredLanguages());
		}
	};

	if (typeof globalThis.addEventListener === "function") {
		globalThis.addEventListener("languagechange", onLanguageChange);
	}

	void followActiveLanguage(
		host,
		options?.preferred ?? preferredLanguages(),
		(next) => {
			if (getState(lifecycleRef)._tag === "Disposed") return;
			registry.set(languageAtom, next);
		},
		onReport,
		withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
	)
		.then((started) => {
			const shouldStop = modifyState(lifecycleRef, (state): readonly [boolean, I18nLifecycleState] => {
				if (state._tag === "Disposed") {
					return [true, state];
				}
				return [false, { _tag: "Active", controller: state.controller, follower: started }];
			});
			if (shouldStop) {
				started.stop();
			}
		})
		.catch(() => {
			// Disposed before startup finished or host closed.
		});

	return {
		languageAtom,
		languageShared,
		language: () => registry.get(languageAtom),
		render: (data) => {
			const current = registry.get(languageAtom);
			return current !== undefined ? renderMessage(data, current) : data.key;
		},
		translator: (catalog) => catalog.reading(() => registry.get(languageAtom)),
		dispose: () => {
			const previous = modifyState(lifecycleRef, (state): readonly [I18nLifecycleState, I18nLifecycleState] => [
				state,
				{ _tag: "Disposed" },
			]);
			if (previous._tag === "Disposed") return;
			previous.controller.abort();
			if (previous._tag === "Active") {
				previous.follower.stop();
			}
			unmount();
			if (typeof globalThis.removeEventListener === "function") {
				globalThis.removeEventListener("languagechange", onLanguageChange);
			}
		},
	};
};

/**
 * Creates a static `PiI18nService` for tests and headless environments.
 */
export const createStaticPiI18n = (initialLanguage: Language | string = "en"): PiI18nService => {
	const current: Language =
		typeof initialLanguage === "string"
			? createLanguage(initialLanguage, EMPTY_TRANSLATIONS, () => {})
			: initialLanguage;

	const registry = AtomRegistry.make();
	const languageAtom = Atom.make<Language | undefined>(current).pipe(Atom.keepAlive);
	const languageShared = UiAtom.share(languageAtom, { name: "pi.i18n/language" });
	const unmount = registry.mount(languageAtom);

	return {
		languageAtom,
		languageShared,
		language: () => registry.get(languageAtom),
		render: (data) => {
			const lang = registry.get(languageAtom);
			return lang !== undefined ? renderMessage(data, lang) : data.key;
		},
		translator: (catalog) => catalog.reading(() => registry.get(languageAtom)),
		dispose: () => {
			unmount();
			registry.dispose();
		},
	};
};

export const PiI18nLayer = (service: PiI18nService): Layer.Layer<PiI18n> => Layer.succeed(PiI18n, service);
