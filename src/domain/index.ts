// Optional `@alchemy.run/domain` adapter — Chord-CJS-safe re-exports (never
// imports the root `@alchemy.run/domain` barrel or `Model`, which pull
// `effect/ConfigProvider` `import.meta?.env`) + `defineDomainThing`.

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

export {
	fromPiSchema,
	PiEpochMsSchema,
	PiGroupIdSchema,
	PiJsonValueSchema,
	PiKeptFromSchema,
	PiKindNameSchema,
	PiMessageDataSchema,
	PiPersonIdSchema,
	PiSessionIdSchema,
	PiThingIdSchema,
	PiThingOrWorkspaceIdSchema,
	PiViewIdSchema,
	PiWorkspaceIdSchema,
	toPiSchema,
} from "../schema.ts";
export {
	type DomainExecutionResult,
	type DomainStoreSnapshot,
	executeDomainCommand,
	foldViewEvents,
	isDirectRejection,
	predictDomainView,
	type SyncDomainExecutionResult,
	tryExecuteDomainCommandSync,
} from "./execute.ts";
export { type DefineDomainThingConfig, defineDomainThing } from "./thing.ts";
export {
	type AnyDomainKind,
	CurrentThingCall,
	type DomainAggregateClass,
	type DomainAggregateStateOf,
	type DomainCommandClass,
	type DomainCommandFieldsOf,
	type DomainCommandRejectionOf,
	type DomainCommandReplyOf,
	type DomainCommandsOf,
	type DomainCommandTagOf,
	type DomainDecideContext,
	type DomainEnvelope,
	type DomainEventClass,
	type DomainEventsOf,
	type DomainMetaOf,
	DomainRejected,
	type DomainRejectedOf,
	type DomainRejectionClass,
	type DomainThing,
	type DomainThingCarrier,
	type DomainThingContract,
	type DomainThingMeta,
	type DomainThingParams,
	type DomainTickConfig,
	type DomainTickRole,
	type DomainTransitionStep,
	type DomainViewClass,
	type DomainViewStateOf,
	type DomainViewsStateOf,
	type DomainWireOutcome,
	domainMetaOf,
	domainRejected,
	type ThingCallInfo,
	ThingCallInfoSchema,
} from "./types.ts";
