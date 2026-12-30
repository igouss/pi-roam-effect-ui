import type {
	Context as ChordContext,
	Contract,
	ParamsOf,
	Reference,
	TickName,
	WithTicks,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import type * as Component from "effect/ui/Component";
import type * as Query from "effect/ui/Query";
import { PiChord } from "./chord.ts";
import { type ChordCommandError, ChordCommandErrorSchema } from "./errors.ts";

export interface DefineChordCommandOptions<
	Key extends string,
	In extends Command.ArgsInput,
	C extends Contract,
	TTick extends TickName<C> | undefined = undefined,
	Success extends Schema.Top = Component.NoopSchema,
	Error extends Schema.Top = typeof ChordCommandErrorSchema,
	G extends Command.GroupField<In> = never,
> {
	readonly name: Key;
	readonly contract: C;
	readonly args?: In | undefined;
	readonly params: (args: Command.ArgsOf<In>) => ParamsOf<C>;
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
	readonly mode?: Command.Mode | undefined;
	readonly group?: ReadonlyArray<G> | undefined;
	readonly success?: Success | undefined;
	readonly error?: Error | undefined;
	readonly mapError?: ((error: ChordCommandError) => Error["Type"]) | undefined;
	readonly invalidates?: ((args: Command.ArgsOf<In>) => ReadonlyArray<Query.Target>) | undefined;
	readonly optimistic?: ((args: Command.ArgsOf<In>) => ReadonlyArray<Query.Patch>) | undefined;
	readonly writes?:
		| ((success: NoInfer<Success["Type"]>, args: Command.ArgsOf<In>) => ReadonlyArray<Query.Write>)
		| undefined;
	readonly run: (
		ref: TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
		args: Command.ArgsOf<In>,
		context: ChordContext,
	) => Promise<Success extends Component.NoopSchema ? unknown : Success["Type"]>;
}

export type ChordCommandService<
	Self,
	Key extends string,
	In extends Command.ArgsInput,
	Success extends Schema.Top,
	Error extends Schema.Top,
	G extends string,
> = Command.Service<Self, Key, Command.ArgsOf<In>, Success, false, Error, G> & {
	readonly layer: Layer.Layer<Self, never, PiChord>;
};

/**
 * Defines a `Command.Service` backed by `PiChord.call`, supporting tick gating,
 * reference `keep` semantics, fiber-interruption -> `AbortSignal` bridging,
 * `mode` (`concurrent` | `switch` | `queue`), `group`, `invalidates`,
 * `optimistic`, `writes`, and optional custom `error` + `mapError`.
 */
export function defineChordCommand<
	const Key extends string,
	C extends Contract,
	const In extends Command.ArgsInput = Record<never, never>,
	TTick extends TickName<C> | undefined = undefined,
	Success extends Schema.Top = Component.NoopSchema,
	Error extends Schema.Top = typeof ChordCommandErrorSchema,
	const G extends Command.GroupField<In> = never,
>(options: DefineChordCommandOptions<Key, In, C, TTick, Success, Error, G>) {
	const errorSchema = (options.error ?? ChordCommandErrorSchema) as Error;

	class ChordCommand extends Command.Service<ChordCommand>()(options.name, {
		args: options.args,
		success: options.success,
		error: errorSchema,
		mode: options.mode,
		group: options.group,
		invalidates: options.invalidates,
		optimistic: options.optimistic,
		writes: options.writes,
	} as never) {}

	const layer = ChordCommand.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return (args: Command.ArgsOf<In>) => {
				const called = chord.call<C, unknown, TTick>(options.contract, options.params(args), {
					tick: options.tick,
					linger: options.linger,
					run: (ref, context) => options.run(ref, args, context),
				});
				if (options.mapError !== undefined) {
					return called.pipe(Effect.mapError(options.mapError));
				}
				return called;
			};
		}) as never,
	);

	return Object.assign(ChordCommand, { layer }) as unknown as ChordCommandService<
		ChordCommand,
		Key,
		In,
		Success,
		Error,
		G
	>;
}
