# Optional `@alchemy.run/domain` Adapter

The `@alchemy.run/domain` integration lives in `src/domain/` and is **strictly optional**: core `igouss-effect-ui/{schema,chord,server,worker,web}` modules have zero runtime dependency on `@alchemy.run/domain`.

## 4-Function Full-Stack Pipeline

See `examples/smoke-consumer/` for a complete 5-file pure-`.ts` plugin:

1. **`domain.ts` (`igouss-effect-ui/domain`)**: Re-exports the 15 Chord-CJS-safe `@alchemy.run/domain/*` building blocks (`Aggregate`, `Command`, `Event`, `Rejection`, `View`, etc.).
2. **`contract.ts` (`defineDomainThing`)**: Compiles an Aggregate + Views into a Pi Roam `ThingKind` + `thingValue` store using `toPiSchema`. Each view becomes a Chord state member; each command becomes a Chord method with closed argument schema and `Accepted { version, reply } | Rejected { rejection }` wire outcome union.
3. **`server.ts` (`serveDomainThing` from `igouss-effect-ui/domain/server`)**:
   - Persists `{ storeVersion, version, state, views }` in Pi Roam's `thingValue`.
   - **Sync fast path**: Executes pure synchronous `decide`/`transitions` directly inside `valueAt.update(...)` on Chord's native `Documents.line` (zero semaphores).
   - **Async OCC path**: Runs Effectful `decide`/`transitions` outside `tx` (providing `CurrentThingCall` and `CurrentChordCtx`) and commits via bounded `version` CAS retries.
   - Supports optional `layer` (`effectRuntime`), `rowFacts` (`setRowFacts`), declared Chord push `events`, and `onMaking`/`onMade`/`onDeleted`/`onCommittedEvents` hooks.
4. **`worker.ts` (`domainThingTools` from `igouss-effect-ui/domain/worker`)**: Auto-derives strictly `kebab-case` Code Mode tools (`get-<view>` and `<kebab-command>`) on top of `defineEffectTool` + `withWorkerThing`.
5. **`web.ts` (`domainThingWeb` from `igouss-effect-ui/domain/web`)**: Composes `watchHold`, `callHold`, `Query.StreamService`, `Command.Service`, and `chordEventSubscription`, unwrapping `Rejected` wire outcomes into typed `DomainRejected` failures and supporting `optimistic: "predict"` via `ViewQuery.patch(...)`.

## Testing

`makeDomainTestHarness(MyThing, options)` (`igouss-effect-ui/testing`) runs the exact same `executeDomainCommand` kernel in memory with zero mocks, while `HtmlScene` + `HtmlLocator` test web views deterministically without React or a browser.
