// Explicit synchronous immutable state helper backed by `effect/MutableRef`.
// Ensures every state transition is a pure `(current) => [result, next]` or `(current) => next`
// update on a single explicit container (zero scattered `let` flags or module globals).

import * as MutableRef from "effect/MutableRef";

export type StateRef<A> = MutableRef.MutableRef<A>;

export const makeState = <A>(initial: A): StateRef<A> => MutableRef.make(initial);

export const getState = <A>(ref: StateRef<A>): A => MutableRef.get(ref);

export const setState = <A>(ref: StateRef<A>, next: A): void => {
	MutableRef.set(ref, next);
};

export const updateState = <A>(ref: StateRef<A>, f: (current: A) => A): void => {
	MutableRef.update(ref, f);
};

export const getAndSetState = <A>(ref: StateRef<A>, next: A): A => MutableRef.getAndSet(ref, next);

export const modifyState = <A, R>(ref: StateRef<A>, f: (current: A) => readonly [R, A]): R => {
	const [result, next] = f(MutableRef.get(ref));
	MutableRef.set(ref, next);
	return result;
};
