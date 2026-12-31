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
	const key = cmdSpec as unknown as object;
	const cached = COMMAND_CODECS_CACHE.get(key);
	if (cached !== undefined) return cached;
	const argsCodec = cmdSpec.argsSchema as unknown as Schema.Codec<Record<string, unknown>, unknown>;
	const outcomeCodec = cmdSpec.outcomeSchema as unknown as Schema.Codec<DomainCommandOutcome, unknown>;
	const compiled: CompiledCommandCodecs = {
		decodeArgs: Schema.decodeUnknownSync(argsCodec),
		decodeOutcome: Schema.decodeUnknownSync(outcomeCodec),
		encodeOutcome: Schema.encodeUnknownSync(outcomeCodec),
	};
	COMMAND_CODECS_CACHE.set(key, compiled);
	return compiled;
}

/** Returns memoized state guards and record/input codecs for a `DomainThing`. */
export function getThingCodecs(domainThing: AnyDomainThing): CompiledThingCodecs {
	const key = domainThing as unknown as object;
	const cached = THING_CODECS_CACHE.get(key);
	if (cached !== undefined) return cached;
	const stateCodec = domainThing.aggregate.definition.state as Schema.Codec<unknown, unknown>;
	const inputCodec = domainThing.inputSchema as unknown as Schema.Codec<unknown, unknown>;
	const storedCodec = domainThing.storedRecordSchema as unknown as Schema.Codec<DomainStoredRecord, unknown>;
	const compiled: CompiledThingCodecs = {
		isAggregateState: Schema.is(stateCodec),
		decodeInput: Schema.decodeUnknownSync(inputCodec),
		decodeRecord: Schema.decodeUnknownSync(storedCodec),
		encodeRecord: Schema.encodeUnknownSync(storedCodec),
	};
	THING_CODECS_CACHE.set(key, compiled);
	return compiled;
}
