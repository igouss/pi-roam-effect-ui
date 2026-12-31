// Explicit synchronous immutable state helper backed by `effect/MutableRef`.
// Ensures every state transition is a pure `(current) => [result, next]` or `(current) => next`
// update on a single explicit container (zero scattered `let` flags or module globals).

import * as MutableRef from "effect/MutableRef";

export type StateRef<A> = MutableRef.MutableRef<A>;

export const makeState = <A>(initial: A): StateRef<A> => {
	// TODO
};

export const getState = <A>(ref: StateRef<A>): A => {
	// TODO
};

export const setState = <A>(ref: StateRef<A>, next: A): void => {
	// TODO
};

export const updateState = <A>(ref: StateRef<A>, f: (current: A) => A): void => {
	// TODO
};

export const getAndSetState = <A>(ref: StateRef<A>, next: A): A => {
	// TODO
};

export const modifyState = <A, R>(ref: StateRef<A>, f: (current: A) => readonly [R, A]): R => {
	// TODO
};
