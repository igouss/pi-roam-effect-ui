// Reactive Pi Roam theme service wrapping `followActiveTheme` and `themeVariables`.
// Zero implicit state: active `Theme` lives in `AtomRegistry`, follower lifecycle in `StateRef`.

import {
	BACKGROUND_CONTEXT,
	FALLBACK_THEMES,
	followActiveTheme,
	type Theme,
	type ThemeFollower,
	themeVariables,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Command from "effect/ui/Command";
import type * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState } from "../state.ts";
import { PiHost } from "./host.ts";
import { makeServiceAtomSubscription, type SubscriptionStreamOptions } from "./sub.ts";

const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/** Static top-level Atom storing Pi Roam's active `Theme` inside each tier's `AtomRegistry`. */
export const PiThemeAtom: Atom.Writable<Theme> = Atom.make<Theme>(FALLBACK_THEMES.light).pipe(Atom.keepAlive);

/** Static top-level `UiAtom.Shared` key usable directly in `Html.component({ reads })`. */
export const PiThemeShared: UiAtom.Shared<"pi.theme/active", Theme> = UiAtom.share(PiThemeAtom, {
	name: "pi.theme/active",
});

export interface PiThemeService {
	readonly themeAtom: Atom.Atom<Theme>;
	readonly themeShared: UiAtom.Shared<"pi.theme/active", Theme>;
	readonly theme: () => Theme;
	readonly themeEffect: Effect.Effect<Theme>;
	readonly mode: () => Theme["mode"];
	readonly modeEffect: Effect.Effect<Theme["mode"]>;
	readonly variables: () => Readonly<Record<string, string>>;
	readonly variablesEffect: Effect.Effect<Readonly<Record<string, string>>>;
	readonly setMode: (mode: Theme["mode"]) => void;
	readonly setModeEffect: (mode: Theme["mode"]) => Effect.Effect<void>;
}

/** Effect UI `Subscription` observing changes to Pi Roam's active `Theme`. */
export const onPiThemeChange = <Msg>(
	onTheme: (theme: Theme) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiTheme | AtomRegistry.AtomRegistry> =>
	{
	// TODO
};

export class PiTheme extends Context.Service<PiTheme, PiThemeService>()("igouss.effect-ui/PiTheme") {
	static readonly theme: Effect.Effect<Theme, never, PiTheme> = Effect.flatMap(PiTheme, (t) => t.themeEffect);
	static readonly mode: Effect.Effect<Theme["mode"], never, PiTheme> = Effect.flatMap(PiTheme, (t) => t.modeEffect);
	static readonly variables: Effect.Effect<Readonly<Record<string, string>>, never, PiTheme> = Effect.flatMap(
		PiTheme,
		(t) => t.variablesEffect,
	);

	static setMode(mode: Theme["mode"]): Effect.Effect<void, never, PiTheme> {
		// TODO
	}

	static readonly onThemeChange = onPiThemeChange;
}

/** Declarative Effect UI command switching Pi Roam's active theme mode. */
export class SetThemeMode extends Command.Service<SetThemeMode>()("igouss.effect-ui/SetThemeMode", {
	args: {
		mode: Schema.Literals(["light", "dark"]),
	},
}) {
	static to(mode: Theme["mode"]) {
		// TODO
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiTheme,
			(theme) =>
				({ mode }) =>
					theme.setModeEffect(mode),
		),
	);
}

export interface PiThemeOptions {
	readonly initialMode?: Theme["mode"] | undefined;
	readonly matchMedia?: ((query: string) => MediaQueryList) | undefined;
}

type PiThemeLifecycle =
	| {
			readonly _tag: "Active";
			readonly desiredMode: Theme["mode"];
			readonly follower: ThemeFollower | undefined;
	  }
	| { readonly _tag: "Disposed" };

/**
 * Acquires a `Scope`-managed `PiThemeService` following Pi Roam's active theme
 * and responding to OS color-scheme changes cleanly. Startup runs in a short-lived
 * `Effect.forkScoped` fiber that attaches `follower.stop()` directly to the parent
 * `Scope` and exits immediately (**0 parked `Effect.never` fibers**).
 */
export const makePiTheme = (
	options?: PiThemeOptions,
): Effect.Effect<PiThemeService, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =>
	{
	// TODO
};

/** Controllable `Scope`-managed static `PiThemeService` for tests and headless environments. */
export const makeStaticPiTheme = (
	initialMode: Theme["mode"] = "light",
): Effect.Effect<
	PiThemeService & { readonly setTheme: (theme: Theme) => void },
	never,
	AtomRegistry.AtomRegistry | Scope.Scope
> =>
	{
	// TODO
};

/** Provides `PiTheme` plus its declarative `SetThemeMode` command. */
export const PiThemeLayer = (service: PiThemeService): Layer.Layer<PiTheme | SetThemeMode> =>
	{
	// TODO
};

/** Live `Scope`-managed `PiTheme` layer over `PiHost` and `AtomRegistry`. */
export const PiThemeLive = (
	options?: PiThemeOptions,
): Layer.Layer<PiTheme | SetThemeMode, never, PiHost | AtomRegistry.AtomRegistry> =>
	{
	// TODO
};
