// Pre-compiled, `WeakMap`-memoized `effect/Schema` codecs shared by server
// execution (`src/server/index.ts`, `src/domain/execute.ts`) and browser
// clients (`src/domain/predict.ts`, `src/web/domain-client.ts`).
// Zero `@alchemy.run/domain` runtime imports.

import * as Schema from "effect/Schema";
import type { AnyDomainThing, DomainCommandOutcome, DomainCommandSpec, DomainStoredRecord } from "./types.ts";

export interface CompiledCommandCodecs {
	readonly decodeArgs: (raw: unknown) => Record<string, unknown>;
	readonly decodeOutcome: (raw: unknown) => DomainCommandOutcome;
	readonly encodeOutcome: (raw: unknown) => unknown;
}

export interface CompiledThingCodecs {
	readonly isAggregateState: (value: unknown) => boolean;
	readonly decodeInput: (raw: unknown) => unknown;
	readonly decodeRecord: (raw: unknown) => DomainStoredRecord;
	readonly encodeRecord: (record: DomainStoredRecord) => unknown;
}

const COMMAND_CODECS_CACHE = new WeakMap<object, CompiledCommandCodecs>();
const THING_CODECS_CACHE = new WeakMap<object, CompiledThingCodecs>();

/** Returns memoized decoders/encoders for a compiled `DomainCommandSpec`. */
export function getCommandCodecs(
	cmdSpec: Pick<DomainCommandSpec, "argsSchema" | "outcomeSchema">,
): CompiledCommandCodecs {
	// TODO
}

/** Returns memoized state guards and record/input codecs for a `DomainThing`. */
export function getThingCodecs(domainThing: AnyDomainThing): CompiledThingCodecs {
	// TODO
}
