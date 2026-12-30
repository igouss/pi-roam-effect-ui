// Chord-CJS-safe re-export of `@alchemy.run/domain` building blocks and the
// `defineDomainThing` full-stack compiler (`contract` + `server` + `worker` + `web`).
// Never imports the root `@alchemy.run/domain` barrel or `@alchemy.run/domain/Model`,
// which pull in `effect/ConfigProvider` (`import.meta?.env`).

import { make as makeRequestContext } from "@alchemy.run/domain/RequestContext";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";

export {
	type Any as AnyAggregate,
	type DecideContext,
	type Decision as AggregateDecision,
	type Envelope,
	type InstanceOf,
	make as Aggregate,
	type Receipt,
} from "@alchemy.run/domain/Aggregate";
export {
	type Any as AnyCommand,
	type Instance as CommandInstance,
	make as Command,
} from "@alchemy.run/domain/Command";
export { type Any as AnyDecision, make as Decision } from "@alchemy.run/domain/Decision";
export {
	type Any as AnyEvent,
	type Instance as EventInstance,
	make as Event,
} from "@alchemy.run/domain/Event";
export { InMemory, make as makeInMemory } from "@alchemy.run/domain/InMemory";
export { Platform } from "@alchemy.run/domain/Platform";
export { type Any as AnyPolicy, make as Policy } from "@alchemy.run/domain/Policy";
export { type Any as AnyProjection, make as Projection } from "@alchemy.run/domain/Projection";
export { type Any as AnyQuery, make as Query } from "@alchemy.run/domain/Query";
export {
	type Any as AnyRejection,
	type Instance as RejectionInstance,
	make as Rejection,
} from "@alchemy.run/domain/Rejection";
export { make as RequestContext } from "@alchemy.run/domain/RequestContext";
export { type Any as AnySaga, make as Saga } from "@alchemy.run/domain/Saga";
export { type Any as AnyStream, make as Stream } from "@alchemy.run/domain/Stream";
export {
	type Any as AnyView,
	make as View,
	type StateOf as ViewStateOf,
} from "@alchemy.run/domain/View";

export const ThingCallInfoSchema = Schema.Struct({
	thing: Schema.String as unknown as Schema.Codec<ThingId, string>,
	workspace: Schema.String as unknown as Schema.Codec<WorkspaceId, string>,
	caller: Schema.Unknown,
	granted: Schema.Array(Schema.String),
});
export type ThingCallInfo = typeof ThingCallInfoSchema.Type;

/**
 * Ambient Pi Roam call metadata provided automatically inside `decide` handlers
 * when a domain command executes via `serveDomainThing` or `createDomainScene`.
 */
export class CurrentThingCall extends makeRequestContext<CurrentThingCall>()(
	"igouss.effect-ui/CurrentThingCall",
	ThingCallInfoSchema,
) {}

export * from "./thing.ts";
