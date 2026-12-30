import {
	type AnyKind,
	type Contract,
	type GroupId,
	type KindName,
	Locate,
	LocateAnswer,
	ManagedRow,
	ManagedThingsList,
	Me,
	type ParamsOf,
	type PersonId,
	PublicBase,
	SelectionList,
	SelectionRow,
	type SessionId,
	str,
	TargetNames,
	TargetThing,
	TargetWorkspace,
	type ThingId,
	ThingListRow,
	ThingsList,
	type ViewId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { PiChord } from "./chord.ts";
import {
	ChordFailedError,
	type ChordQueryError,
	ChordQueryErrorSchema,
	type ChordUnavailableError,
	isChordUnavailableError,
} from "./errors.ts";
import { contractReadSnapshotSchema, fromPiSchema } from "./schema.ts";

export interface ChordHoldQueryOptions<
	Name extends string,
	Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices },
	C extends Contract,
	DataSchema extends Query.Service.NoServices,
	TTicks extends ReadonlyArray<string> | undefined = undefined,
	ErrorSchema extends Query.Service.NoServices = typeof ChordQueryErrorSchema,
> {
	readonly name: Name;
	readonly contract: C;
	readonly args?: Args | undefined;
	readonly params: (args: Query.Service.ArgsSchema<Args>["Type"]) => ParamsOf<C>;
	readonly read: ReadonlyArray<string>;
	readonly dataSchema: DataSchema;
	readonly tickNames?: TTicks | undefined;
	readonly error?: ErrorSchema | undefined;
	readonly mapError?: ((error: ChordQueryError) => ErrorSchema["Type"]) | undefined;
	readonly linger?: boolean | undefined;
	readonly idleTimeToLive?: Duration.Input | undefined;
	readonly tags?: ReadonlyArray<Query.Tag> | undefined;
	readonly persist?: boolean | undefined;
	readonly reactivityKeys?: ((args: Query.Service.ArgsSchema<Args>["Type"]) => Reactivity.KeysInput) | undefined;
	readonly server?: boolean | undefined;
	readonly refetchOnVisibility?: boolean | undefined;
	readonly refetchOnConnectivity?: boolean | undefined;
}

type SnapshotSchemaOf<
	DataSchema extends Query.Service.NoServices,
	TTicks extends ReadonlyArray<string> | undefined,
> = Schema.Struct<{
	readonly data: DataSchema;
	readonly can: TTicks extends readonly [string, ...Array<string>]
		? Schema.Struct<{ readonly [K in TTicks[number]]: Schema.Boolean }>
		: Schema.$Record<Schema.String, Schema.Boolean>;
}>;

export type ChordHoldQueryService<
	Self,
	Name extends string,
	Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices },
	DataSchema extends Query.Service.NoServices,
	TTicks extends ReadonlyArray<string> | undefined = undefined,
	ErrorSchema extends Query.Service.NoServices = typeof ChordQueryErrorSchema,
> = Query.StreamService<
	Self,
	Name,
	Query.Service.ArgsSchema<Args>,
	SnapshotSchemaOf<DataSchema, TTicks>,
	ErrorSchema
> & {
	readonly layer: Layer.Layer<Self, never, PiChord>;
};

/**
 * Defines a `Query.StreamService` backed by `PiChord.watch`, emitting pure
 * `Schema`-serializable `{ readonly data, readonly can }` snapshots.
 *
 * Defaults `idleTimeToLive` to `"30 seconds"` (`0` when `linger: false`).
 */
export function defineChordHoldQuery<
	const Name extends string,
	C extends Contract,
	DataSchema extends Query.Service.NoServices,
	const Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices } = Record<
		never,
		never
	>,
	const TTicks extends ReadonlyArray<string> | undefined = undefined,
	ErrorSchema extends Query.Service.NoServices = typeof ChordQueryErrorSchema,
>(options: ChordHoldQueryOptions<Name, Args, C, DataSchema, TTicks, ErrorSchema>) {
	const snapshotSchema = contractReadSnapshotSchema(options.dataSchema, options.tickNames);
	const errorSchema = (options.error ?? ChordQueryErrorSchema) as ErrorSchema;
	const idleTimeToLive: Duration.Input = options.idleTimeToLive ?? (options.linger === false ? 0 : "30 seconds");

	class ChordHoldQuery extends Query.StreamService<ChordHoldQuery>()(options.name, {
		args: options.args,
		success: snapshotSchema,
		error: errorSchema,
		idleTimeToLive,
		tags: options.tags,
		persist: options.persist,
		reactivityKeys: options.reactivityKeys,
		server: options.server,
		refetchOnVisibility: options.refetchOnVisibility,
		refetchOnConnectivity: options.refetchOnConnectivity,
	} as never) {}

	const layer = ChordHoldQuery.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return (args: Query.Service.ArgsSchema<Args>["Type"]) => {
				const raw = chord.watch<
					C,
					DataSchema["Type"],
					TTicks extends ReadonlyArray<string> ? TTicks[number] : string
				>(options.contract, options.params(args), options.read, {
					linger: options.linger,
					ticks: options.tickNames,
				});
				if (options.mapError !== undefined) {
					return raw.pipe(Stream.mapError(options.mapError));
				}
				return raw;
			};
		}) as never,
	);

	return Object.assign(ChordHoldQuery, { layer }) as unknown as ChordHoldQueryService<
		ChordHoldQuery,
		Name,
		Args,
		DataSchema,
		TTicks,
		ErrorSchema
	>;
}

const WorkspaceIdSchema = fromPiSchema(str<WorkspaceId>(), { identifier: "WorkspaceId" });
const ThingIdSchema = fromPiSchema(str<ThingId>(), { identifier: "ThingId" });
const PersonIdSchema = fromPiSchema(str<PersonId>(), { identifier: "PersonId" });
const SessionIdSchema = fromPiSchema(str<SessionId>(), { identifier: "SessionId" });
const GroupIdSchema = fromPiSchema(str<GroupId>(), { identifier: "GroupId" });
const KindNameSchema = fromPiSchema(str<KindName>(), { identifier: "KindName" });
const ViewIdSchema = fromPiSchema(str<ViewId>(), { identifier: "ViewId" });

export interface DefineThingQueryOptions<
	Name extends string,
	DataSchema extends Query.Service.NoServices,
	TTicks extends ReadonlyArray<string> | undefined = undefined,
> {
	readonly name: Name;
	readonly read: ReadonlyArray<string>;
	readonly dataSchema: DataSchema;
	readonly tickNames?: TTicks | undefined;
	readonly linger?: boolean | undefined;
	readonly idleTimeToLive?: Duration.Input | undefined;
	readonly tags?: ReadonlyArray<Query.Tag> | undefined;
}

/**
 * Defines a `Query.StreamService` for a Pi Roam thing kind, wrapping
 * `Kind.contract` with `{ workspace, thing }` params.
 */
export function defineThingQuery<
	K extends Pick<AnyKind, "contract">,
	const Name extends string,
	DataSchema extends Query.Service.NoServices,
	const TTicks extends ReadonlyArray<string> | undefined = undefined,
>(Kind: K, options: DefineThingQueryOptions<Name, DataSchema, TTicks>) {
	return defineChordHoldQuery({
		name: options.name,
		contract: Kind.contract,
		args: {
			workspace: WorkspaceIdSchema,
			thing: ThingIdSchema,
		},
		params: ({ workspace, thing }) => ({ workspace, thing }) as unknown as ParamsOf<K["contract"]>,
		read: options.read,
		dataSchema: options.dataSchema,
		tickNames: options.tickNames,
		linger: options.linger,
		idleTimeToLive: options.idleTimeToLive,
		tags: options.tags,
	});
}

// --- Standard things-layer queries ---

const ListEnvelope = <Item extends Schema.Top & { readonly DecodingServices: never; readonly EncodingServices: never }>(
	item: Item,
) =>
	Schema.Struct({
		rows: Schema.Array(item),
		moreAfter: Schema.Boolean,
	});

const OpensWithSchema = Schema.NullOr(
	Schema.Union([
		Schema.Struct({
			kind: Schema.Literal("view"),
			view: ViewIdSchema,
		}),
		Schema.Struct({
			kind: Schema.Literal("app"),
			app: ViewIdSchema,
		}),
	]),
);

const WorkspaceInfoSchema = Schema.Union([
	Schema.Struct({
		present: Schema.Literal(true),
		workspace: WorkspaceIdSchema,
		name: Schema.String,
		kind: KindNameSchema,
		parent: Schema.NullOr(WorkspaceIdSchema),
		opensWith: OpensWithSchema,
		private: Schema.Boolean,
		showsThings: Schema.Boolean,
	}),
	Schema.Struct({
		present: Schema.Literal(false),
		workspace: WorkspaceIdSchema,
		name: Schema.String,
		kind: KindNameSchema,
		parent: Schema.NullOr(WorkspaceIdSchema),
		opensWith: OpensWithSchema,
	}),
]);

const WorkspaceInfoDataSchema = Schema.Struct({
	info: WorkspaceInfoSchema,
});

/** Reads `Workspace.info` for any present or inert holder. */
export const WorkspaceQuery = defineChordHoldQuery({
	name: "pi.things/Workspace",
	contract: Workspace,
	args: { workspace: WorkspaceIdSchema },
	params: ({ workspace }) => ({ workspace }),
	read: ["info"],
	dataSchema: WorkspaceInfoDataSchema,
	tickNames: ["present", "request", "make", "move", "rename", "hide", "share"] as const,
});

const ThingsListDataSchema = Schema.Struct({
	list: ListEnvelope(fromPiSchema(ThingListRow, { identifier: "ThingListRow" })),
});

export const ThingsListQuery = defineChordHoldQuery({
	name: "pi.things/ThingsList",
	contract: ThingsList,
	args: {
		workspace: WorkspaceIdSchema,
		kind: KindNameSchema,
		from: Schema.Literals(["", "above", "here"]),
	},
	params: ({ workspace, kind, from }) => ({ workspace, kind, from }),
	read: ["list"],
	dataSchema: ThingsListDataSchema,
});

const ManagedThingsListDataSchema = Schema.Struct({
	list: ListEnvelope(fromPiSchema(ManagedRow, { identifier: "ManagedRow" })),
});

export const ManagedThingsListQuery = defineChordHoldQuery({
	name: "pi.things/ManagedThingsList",
	contract: ManagedThingsList,
	args: {
		workspace: WorkspaceIdSchema,
		kind: KindNameSchema,
		from: Schema.Literals(["", "above", "here"]),
	},
	params: ({ workspace, kind, from }) => ({ workspace, kind, from }),
	read: ["list"],
	dataSchema: ManagedThingsListDataSchema,
});

const SelectionListDataSchema = Schema.Struct({
	list: ListEnvelope(fromPiSchema(SelectionRow, { identifier: "SelectionRow" })),
});

export const SelectionListQuery = defineChordHoldQuery({
	name: "pi.things/SelectionList",
	contract: SelectionList,
	args: {
		screen: Schema.String,
		selection: Schema.String,
		workspace: WorkspaceIdSchema,
	},
	params: ({ screen, selection, workspace }) => ({ screen, selection, workspace }),
	read: ["list"],
	dataSchema: SelectionListDataSchema,
});

const LocateDataSchema = Schema.Struct({
	located: fromPiSchema(LocateAnswer, { identifier: "LocateAnswer" }),
});

export const LocateQuery = defineChordHoldQuery({
	name: "pi.things/Locate",
	contract: Locate,
	args: {
		workspace: WorkspaceIdSchema,
		thing: ThingIdSchema,
		person: PersonIdSchema,
		group: GroupIdSchema,
		under: WorkspaceIdSchema,
	},
	params: ({ workspace, thing, person, group, under }) => ({
		workspace,
		thing,
		person,
		group,
		under,
	}),
	read: ["located"],
	dataSchema: LocateDataSchema,
});

const TargetNamesDataSchema = Schema.Struct({
	workspaces: ListEnvelope(fromPiSchema(TargetWorkspace, { identifier: "TargetWorkspace" })),
	things: ListEnvelope(fromPiSchema(TargetThing, { identifier: "TargetThing" })),
});

export const TargetNamesQuery = defineChordHoldQuery({
	name: "pi.things/TargetNames",
	contract: TargetNames,
	args: {
		workspaces: Schema.String,
		things: Schema.String,
		at: WorkspaceIdSchema,
	},
	params: ({ workspaces, things, at }) => ({ workspaces, things, at }),
	read: ["workspaces", "things"],
	dataSchema: TargetNamesDataSchema,
});

const MeValueSchema = Schema.Union([
	Schema.Struct({
		kind: Schema.Literal("person"),
		person: PersonIdSchema,
		name: Schema.String,
		owner: Schema.Boolean,
	}),
	Schema.Struct({
		kind: Schema.Literal("agent"),
		session: SessionIdSchema,
	}),
]);

const MeDataSchema = Schema.Struct({
	me: MeValueSchema,
});

export const MeQuery = defineChordHoldQuery({
	name: "pi.things/Me",
	contract: Me,
	args: {},
	params: () => ({}),
	read: ["me"],
	dataSchema: MeDataSchema,
});

const PublicBaseDataSchema = Schema.Struct({
	base: Schema.NullOr(Schema.String),
	host: Schema.NullOr(Schema.String),
});

export const PublicBaseQuery = defineChordHoldQuery({
	name: "pi.things/PublicBase",
	contract: PublicBase,
	args: {},
	params: () => ({}),
	read: ["base", "host"],
	dataSchema: PublicBaseDataSchema,
});

/** Combined Layer providing all standard things-layer queries (requires `PiChord`). */
export const StandardQueriesLayer = Layer.mergeAll(
	WorkspaceQuery.layer,
	ThingsListQuery.layer,
	ManagedThingsListQuery.layer,
	SelectionListQuery.layer,
	LocateQuery.layer,
	TargetNamesQuery.layer,
	MeQuery.layer,
	PublicBaseQuery.layer,
);

// --- Canonical 4-state (+ optional empty) query result matcher ---

export interface QueryWaitingMeta {
	readonly waiting: boolean;
}

export interface MatchQueryResultHandlers<A, E, Out> {
	readonly loading: (meta: QueryWaitingMeta) => Out;
	readonly unavailable: (error: ChordUnavailableError, meta: QueryWaitingMeta) => Out;
	readonly failed: (error: Exclude<E, ChordUnavailableError> | ChordFailedError, meta: QueryWaitingMeta) => Out;
	readonly isEmpty?: ((value: A) => boolean) | undefined;
	readonly empty?: ((value: A, meta: QueryWaitingMeta) => Out) | undefined;
	readonly ready: (value: A, meta: QueryWaitingMeta) => Out;
}

/**
 * Exhaustively matches an `AsyncResult<A, E>` into the 4 canonical Chord UI
 * states (`loading`, `unavailable`, `failed`, `ready`) plus an optional `empty`
 * state, preserving `{ waiting: result.waiting }` on every branch.
 */
export function matchQueryResult<A, E, Out>(
	result: AsyncResult.AsyncResult<A, E>,
	handlers: MatchQueryResultHandlers<A, E, Out>,
): Out {
	const meta: QueryWaitingMeta = { waiting: result.waiting };

	if (AsyncResult.isInitial(result)) {
		return handlers.loading(meta);
	}

	if (AsyncResult.isFailure(result)) {
		const typed = Cause.findErrorOption(result.cause);
		if (Option.isSome(typed)) {
			if (isChordUnavailableError(typed.value)) {
				return handlers.unavailable(typed.value, meta);
			}
			return handlers.failed(typed.value as Exclude<E, ChordUnavailableError>, meta);
		}
		return handlers.failed(
			new ChordFailedError({
				code: "defect",
				message: Cause.pretty(result.cause),
				retryable: false,
			}),
			meta,
		);
	}

	if (handlers.isEmpty !== undefined && handlers.empty !== undefined && handlers.isEmpty(result.value)) {
		return handlers.empty(result.value, meta);
	}
	return handlers.ready(result.value, meta);
}
