// Single canonical `@alchemy.run/domain` `RequestContext` service carrying
// Pi Roam call metadata (`thing`, `workspace`, `caller`, `granted`) into
// aggregate `decide` and `transitions` handlers without circular imports.

import { make as makeRequestContext } from "@alchemy.run/domain/RequestContext";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import { PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";

export const ThingCallInfoSchema = Schema.Struct({
	thing: PiThingIdSchema,
	workspace: PiWorkspaceIdSchema,
	caller: Schema.Unknown,
	granted: Schema.Array(Schema.String),
});
export type ThingCallInfo = typeof ThingCallInfoSchema.Type;

/**
 * Ambient Pi Roam call metadata provided automatically inside `decide` and
 * `transitions` handlers when a domain command executes via `serveDomainThing`
 * or `makeDomainTestHarness`.
 */
export class CurrentThingCall extends makeRequestContext<CurrentThingCall>()(
	"igouss.effect-ui/CurrentThingCall",
	ThingCallInfoSchema,
) {}

/**
 * `@alchemy.run/domain` command middleware declaring that `decide` and
 * `transitions` may read `CurrentThingCall` without casts.
 */
export class ThingCallMiddleware extends RpcMiddleware.Service<ThingCallMiddleware, { provides: CurrentThingCall }>()(
	"igouss.effect-ui/ThingCallMiddleware",
) {}
