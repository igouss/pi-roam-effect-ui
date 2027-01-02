// Chord Web Registry tokens for `igouss.effect-ui`.

import type {
	EffectUiDebugSink,
	EffectUiDebugSinkFactory,
	EffectUiDebugSinkHandle,
	HostTier,
	HostTierProvider,
} from "../../src/web/host-tier.ts";
import { effectUiPlugin } from "./plugin.ts";

export type {
	EffectUiDebugSink,
	EffectUiDebugSinkFactory,
	EffectUiDebugSinkHandle,
	HostTier,
	HostTierProvider,
};

/** Chord Web Registry serving the singleton page-wide `HostTierProvider` for `igouss.effect-ui`. */
export const EffectUiHost = effectUiPlugin.registry<HostTierProvider, HostTierProvider | undefined>(
	"host-tier",
	{ version: 4 },
);

/**
 * Chord Web Registry extension hook letting optional companion plugins (such as
 * `igouss.effect-ui-devtools`) attach live `MessageLog` and `Controllables` sinks.
 */
export const EffectUiDebugSinks = effectUiPlugin.registry<
	readonly EffectUiDebugSinkFactory[],
	readonly EffectUiDebugSinkFactory[]
>("debug-sinks", { version: 1 });
