// Evolution-driven fitness functions guarding historical regressions across git history & Rounds 1-7.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { plugin as makePlugin, type Schema as PiSchema, viewer } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
// @ts-expect-error -- jsdom has no bundled .d.ts in devDependencies
import { JSDOM } from "jsdom";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { NotesTooLong, TitleEmpty } from "../examples/smoke-consumer/domain.ts";
import { createBrowserDevToolsSink } from "../plugins/effect-ui-devtools/browser-sink.ts";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import { isDirectRejection } from "../src/domain/predict.ts";
import { createHostTier, mountIsland } from "../src/platform.ts";
import { makeTestPiHost, makeTestPiLayer } from "../src/testing/index.ts";

const ROOT = resolve(".");

function collectFiles(dir: string, pred: (p: string) => boolean): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, e.name);
		if (e.isDirectory()) out.push(...collectFiles(full, pred));
		else if (pred(full)) out.push(full);
	}
	return out;
}

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function assertNormalizedSchema(schema: unknown, path: string): void {
	if (typeof schema === "boolean" || !isRec(schema)) return;
	assert.equal("$schema" in schema, false, `${path} has $schema`);
	assert.equal("oneOf" in schema, false, `${path} has oneOf`);
	assert.equal("definitions" in schema, false, `${path} has definitions`);
	assert.notEqual(schema.type, "undefined", `${path} has type undefined`);
	const hasProps = isRec(schema.properties);
	if ((schema.type === "object" || hasProps) && hasProps && !isRec(schema.patternProperties)) {
		assert.equal(schema.additionalProperties, false, `${path} must set additionalProperties: false`);
	}
	for (const dict of ["properties", "patternProperties", "$defs"] as const) {
		if (isRec(schema[dict])) {
			for (const [k, v] of Object.entries(schema[dict])) assertNormalizedSchema(v, `${path}.${dict}.${k}`);
		}
	}
	for (const key of ["anyOf", "allOf", "prefixItems"] as const) {
		const list = schema[key];
		if (Array.isArray(list)) {
			for (let i = 0; i < list.length; i += 1) assertNormalizedSchema(list[i], `${path}.${key}[${i}]`);
		}
	}
	if (Array.isArray(schema.items)) {
		for (let i = 0; i < schema.items.length; i += 1) assertNormalizedSchema(schema.items[i], `${path}.items[${i}]`);
	} else if (schema.items !== undefined) {
		assertNormalizedSchema(schema.items, `${path}.items`);
	}
	if (isRec(schema.additionalProperties)) {
		assertNormalizedSchema(schema.additionalProperties, `${path}.additionalProperties`);
	}
}

interface HandleLike {
	readonly constructor?: { readonly name?: string };
	readonly hasRef?: () => boolean;
}

function refedHandles(): Set<HandleLike> {
	const fn = (process as unknown as { readonly _getActiveHandles?: () => HandleLike[] })._getActiveHandles;
	if (typeof fn !== "function") return new Set();
	return new Set(fn.call(process).filter((h) => typeof h?.hasRef !== "function" || h.hasRef()));
}

function extractLocaleKeys(src: string, locale: string): ReadonlyMap<string, "fn" | "str"> {
	const m0 = new RegExp(`\\b${locale}\\s*:\\s*\\{`).exec(src);
	assert.ok(m0 !== null, `Missing locale "${locale}"`);
	let depth = 1;
	let end = m0.index + m0[0].length;
	while (end < src.length && depth > 0) {
		if (src[end] === "{") depth += 1;
		else if (src[end] === "}") depth -= 1;
		end += 1;
	}
	const body = src.slice(m0.index + m0[0].length, end - 1);
	const out = new Map<string, "fn" | "str">();
	const re = /^\s*([a-zA-Z0-9_]+)\s*:\s*([\s\S]*?)(?=,\s*(?:[a-zA-Z0-9_]+\s*:|$))/gm;
	for (let m = re.exec(body); m !== null; m = re.exec(body)) {
		out.set(m[1]!, m[2]!.trim().startsWith("(") ? "fn" : "str");
	}
	return out;
}

describe("Evolution Fitness — Nix, Manifests & Host Packages", () => {
	it("keeps flake.nix tarballs, SRI hashes, and extraRm in sync with package.json & lockfile", () => {
		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { readonly dependencies: Record<string, string> };
		const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
			readonly packages: Record<
				string,
				{ readonly resolved?: string; readonly integrity?: string; readonly dependencies?: Record<string, string> }
			>;
		};
		const flake = readFileSync("flake.nix", "utf8");
		assert.ok(flake.includes("allowedReferences = [ ];"));
		for (const rmDir of [
			"test",
			"docs",
			"domain",
			"examples",
			"lint",
			"biome.json",
			"tsconfig.json",
			"flake.nix",
			"package-lock.json",
		]) {
			assert.ok(flake.includes(`"${rmDir}"`), `flake.nix extraRm missing "${rmDir}"`);
		}
		const unpacked = [...flake.matchAll(/unpack\s+"(node_modules\/[^"]+)"/g)].map((m) => m[1]!);
		assert.ok(unpacked.length >= 3);
		for (const dep of [...Object.keys(pkg.dependencies), "@alchemy.run/domain"]) {
			const k = `node_modules/${dep}`;
			assert.ok(unpacked.includes(k), `flake.nix missing unpack "${k}"`);
			assert.ok(flake.includes(`$dest/${k}`), `flake.nix missing copy "$dest/${k}"`);
		}
		for (const k of unpacked) {
			const entry = lock.packages[k];
			assert.ok(entry !== undefined, `lockfile missing "${k}"`);
			assert.match(entry.resolved ?? "", /^https:\/\//);
			assert.match(entry.integrity ?? "", /^sha512-/);
		}
		for (const k of ["node_modules/effect", "node_modules/@effect/ui-devtools"]) {
			assert.deepEqual(Object.keys(lock.packages[k]?.dependencies ?? {}), []);
		}
	});

	it("passes Pi Roam official readManifest, pluginTsName, reservedName, and hostDependencyIn", async () => {
		const mm = (await import("../node_modules/@earendil-works/pi-roam/dist/src/plugin-manifest.js")) as unknown as {
			readonly readManifest: (
				text: string,
				origin: string,
				ver: string,
			) => {
				readonly kind: string;
				readonly error?: string;
				readonly warnings?: string[];
				readonly manifest?: { readonly name: string };
			};
			readonly pluginTsName: (text: string) => {
				readonly kind: string;
				readonly name?: string;
				readonly why?: string;
			};
			readonly reservedName: (name: string) => boolean;
		};
		const hm = (await import("../node_modules/@earendil-works/pi-roam/dist/src/host-packages.js")) as unknown as {
			readonly HOST_PACKAGES: ReadonlySet<string>;
			readonly hostDependencyIn: (f: Record<string, unknown>, h: ReadonlySet<string>) => unknown;
		};
		assert.equal(hm.hostDependencyIn(JSON.parse(readFileSync("package.json", "utf8")), hm.HOST_PACKAGES), undefined);
		for (const dir of ["plugins/effect-ui", "plugins/effect-ui-devtools", "examples/smoke-consumer"]) {
			const r = mm.readManifest(readFileSync(`${dir}/plugin.json`, "utf8"), "owner", "1.12.0");
			assert.equal(r.kind, "read", `${dir}/plugin.json: ${r.error}`);
			assert.deepEqual(r.warnings, []);
			const name = r.manifest!.name;
			assert.equal(mm.reservedName(name), false);
			const mk = mm.pluginTsName(readFileSync(`${dir}/plugin.ts`, "utf8"));
			assert.equal(mk.kind, "name", `${dir}/plugin.ts: ${mk.why}`);
			assert.equal(mk.name, name);
		}
	});
});

describe("Evolution Fitness — Service IDs, Handles, Wire Schemas & Rejections", () => {
	it("assigns globally unique IDs across Effect services, middleware, RequestContext, Query, Command, and UiAtom.share", () => {
		const files = [
			...collectFiles(resolve("src"), (p) => p.endsWith(".ts") && !p.includes(`${resolve("src/testing")}/`)),
			...collectFiles(resolve("plugins"), (p) => p.endsWith(".ts")),
		];
		const patterns: ReadonlyArray<readonly [string, RegExp]> = [
			["Context.Service", /\bContext\.Service<[\s\S]*?>\s*\(\)\s*\(\s*"([^"]+)"/g],
			["RpcMiddleware.Service", /\bRpcMiddleware\.Service<[\s\S]*?>\s*\(\)\s*\(\s*"([^"]+)"/g],
			["makeRequestContext", /\bmakeRequestContext<[\s\S]*?>\s*\(\)\s*\(\s*"([^"]+)"/g],
			["Query.Service", /\bQuery\.(?:Stream)?Service<[\s\S]*?>\s*\(\)\s*\(\s*"([^"]+)"/g],
			["Command.Service", /\bCommand\.Service<[\s\S]*?>\s*\(\)\s*\(\s*"([^"]+)"/g],
			["UiAtom.share", /\bUiAtom\.share\s*\([^,]+,\s*(?:"([^"]+)"|\{\s*name\s*:\s*"([^"]+)")/g],
		];
		const seen = new Map<string, string>();
		for (const file of files) {
			const clean = stripComments(readFileSync(file, "utf8"));
			const rel = relative(ROOT, file);
			for (const [kind, re] of patterns) {
				re.lastIndex = 0;
				for (let m = re.exec(clean); m !== null; m = re.exec(clean)) {
					const id = m[1] ?? m[2]!;
					const prior = seen.get(id);
					assert.equal(prior, undefined, `Duplicate ${kind} ID "${id}" in ${rel} (was ${prior})`);
					seen.set(id, `${rel} (${kind})`);
				}
			}
		}
		assert.ok(seen.size >= 20, `Expected at least 20 unique IDs, got ${seen.size}`);
	});

	it("leaves zero net new ref'd Node handles after mount, watch, linger, and dispose", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
		const saved = {
			window: (globalThis as { window?: unknown }).window,
			document: (globalThis as { document?: unknown }).document,
			HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
			Node: (globalThis as { Node?: unknown }).Node,
			requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame,
			cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
		};
		Object.assign(globalThis, {
			window: dom.window,
			document: dom.window.document,
			HTMLElement: dom.window.HTMLElement,
			Node: dom.window.Node,
			requestAnimationFrame: (cb: (ts: number) => void) => setTimeout(() => cb(Date.now()), 0),
			cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
		});

		const before = refedHandles();
		const tier = createHostTier(makeTestPiHost().host as never);
		const testPi = makeTestPiLayer();
		const devtools = createBrowserDevToolsSink({ id: "fitness-sink" });
		const scope = Effect.runSync(Scope.make());
		try {
			const Dummy = Html.component({
				name: "FitnessDummy",
				props: Schema.Struct({}),
				model: Schema.Null,
				message: Schema.Never,
			}).make({
				init: () => null,
				update: ($) => $,
				view: (h) => h.div("fitness"),
			});
			const mounted = mountIsland({
				tier,
				container: dom.window.document.getElementById("root")!,
				key: "fitness-island",
				component: Dummy as never,
				props: {},
				getLinks: () => ({ open: () => {}, replace: () => {} }) as never,
			});
			const fakeThing = makePlugin("acme.fitness").thing("item", {
				version: 1,
				input: {},
				state: { value: { type: "string" } as PiSchema<string> },
				methods: {},
				ticks: {
					read: { label: { namespace: "acme.fitness", key: "r", params: [] }, atLeast: viewer, gives: ["value"] },
				},
			});
			await Effect.runPromise(Layer.buildWithScope(tier.layer, scope));
			const pin = tier.chord.pinHydrated(
				fakeThing.contract,
				{ workspace: "ws-1" as never, thing: "t-1" as never },
				{ data: { value: "hi" }, can: { read: {} } },
			);
			const fiber = await Effect.runPromise(
				tier.chord
					.watch(fakeThing.contract, { workspace: "ws-1" as never, thing: "t-1" as never }, ["value"], {
						linger: true,
					})
					.pipe(Stream.runDrain, Effect.forkIn(scope)),
			);
			await Effect.runPromise(Effect.yieldNow);
			await Effect.runPromise(Fiber.interrupt(fiber));
			pin.unpin();
			mounted.dispose();
		} finally {
			await Effect.runPromise(Scope.close(scope, Exit.void));
			devtools.dispose();
			testPi.dispose();
			tier.dispose();
			await new Promise((r) => setImmediate(r));
			Object.assign(globalThis, saved);
			dom.window.close();
		}
		const leaked = [...refedHandles()].filter((h) => !before.has(h)).map((h) => h.constructor?.name ?? "Handle");
		assert.deepEqual(leaked, [], `Leaked ref'd handles: ${leaked.join(", ")}`);
	});

	it("normalizes Chord wire JSON Schemas on SmokeDoc and EffectUiInspector", () => {
		assert.ok(SmokeDoc.contract.fingerprint.length > 0);
		assert.ok(EffectUiInspector.contract.fingerprint.length > 0);
		assertNormalizedSchema(SmokeDoc.wireStoredRecordSchema, "SmokeDoc.wireStoredRecordSchema");
		for (const [k, v] of Object.entries(SmokeDoc.views)) {
			assertNormalizedSchema(v.wireStateSchema, `SmokeDoc.views.${k}.wireStateSchema`);
		}
		for (const [tag, c] of Object.entries(SmokeDoc.commands)) {
			assertNormalizedSchema(c.wireArgsSchema, `SmokeDoc.commands.${tag}.wireArgsSchema`);
			assertNormalizedSchema(c.wireOutcomeSchema, `SmokeDoc.commands.${tag}.wireOutcomeSchema`);
		}
		const c = EffectUiInspector.contract as unknown as {
			readonly state?: Record<string, unknown>;
			readonly methods?: Record<string, { readonly accepts?: unknown; readonly returns?: unknown }>;
			readonly events?: Record<string, unknown>;
		};
		for (const [k, s] of Object.entries(c.state ?? {})) assertNormalizedSchema(s, `Inspector.state.${k}`);
		for (const [k, m] of Object.entries(c.methods ?? {})) {
			assertNormalizedSchema(m.accepts, `Inspector.methods.${k}.accepts`);
			assertNormalizedSchema(m.returns, `Inspector.methods.${k}.returns`);
		}
		for (const [k, e] of Object.entries(c.events ?? {})) assertNormalizedSchema(e, `Inspector.events.${k}`);
	});

	it("distinguishes direct Rejection instances from Effect.fail(rejection)", () => {
		const tags = SmokeDoc.commands.ConfigureSmokeDoc!.rejectionTags;
		const r1 = new TitleEmpty();
		const r2 = new NotesTooLong({ maxLength: 500, actualLength: 501 });
		assert.equal(Effect.isEffect(r1), true);
		assert.equal(isDirectRejection(r1, tags), true);
		assert.equal(isDirectRejection(r2, tags), true);
		assert.equal(isDirectRejection(Effect.fail(r1), tags), false);
		assert.equal(isDirectRejection(Effect.succeed([]), tags), false);
	});
});

describe("Evolution Fitness — i18n Parity & Live Biome/GritQL Rules", () => {
	it("keeps i18n locale keys in parity and validates messages.message(...) references", () => {
		const dirs: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
			["plugins/effect-ui", ["en", "de"]],
			["plugins/effect-ui-devtools", ["en", "de"]],
			["examples/smoke-consumer", ["en"]],
		];
		for (const [dir, locales] of dirs) {
			const src = readFileSync(join(dir, "messages.ts"), "utf8");
			const base = extractLocaleKeys(src, locales[0]!);
			assert.ok(base.size > 0);
			for (const loc of locales.slice(1)) {
				const other = extractLocaleKeys(src, loc);
				assert.deepEqual([...other.keys()].sort(), [...base.keys()].sort(), `${dir} ${loc} keys mismatch`);
				for (const [k, kind] of base) assert.equal(other.get(k), kind, `${dir} ${loc}.${k} kind mismatch`);
			}
			for (const file of collectFiles(resolve(dir), (p) => p.endsWith(".ts"))) {
				const clean = stripComments(readFileSync(file, "utf8"));
				for (const m of clean.matchAll(/messages\.message\(\s*"([^"]+)"/g)) {
					assert.equal(base.has(m[1]!), true, `${relative(ROOT, file)} unknown message key "${m[1]}"`);
				}
			}
		}
	});

	it("rejects synthetic regressions through biome.json and lint/*.grit in an isolated sandbox", () => {
		const tmpDir = mkdtempSync(join(tmpdir(), "biome-fitness-"));
		try {
			cpSync(resolve("biome.json"), join(tmpDir, "biome.json"));
			symlinkSync(resolve("lint"), join(tmpDir, "lint"), "dir");
			symlinkSync(resolve("node_modules"), join(tmpDir, "node_modules"), "dir");
			mkdirSync(join(tmpDir, "src/web"), { recursive: true });
			mkdirSync(join(tmpDir, "examples/smoke-consumer"), { recursive: true });

			writeFileSync(join(tmpDir, "src/parked.ts"), "export const x = Effect.never;\n");
			writeFileSync(join(tmpDir, "src/web/mount.ts"), "export const m = BrowserHost.mount(a, b);\n");
			writeFileSync(
				join(tmpDir, "src/web/server-leak.ts"),
				'import { thingServer } from "@earendil-works/pi-roam/v1/server";\nexport { thingServer };\n',
			);
			writeFileSync(
				join(tmpDir, "src/web/domain-leak.ts"),
				'import type { Any } from "@alchemy.run/domain/Aggregate";\nexport type X = Any;\n',
			);
			writeFileSync(
				join(tmpDir, "examples/smoke-consumer/web.ts"),
				'import { createElement } from "react";\nexport { createElement };\n',
			);

			const res = spawnSync(process.execPath, [resolve("node_modules/@biomejs/biome/bin/biome"), "lint", "."], {
				cwd: tmpDir,
				encoding: "utf8",
			});
			const out = `${res.stdout}\n${res.stderr}`;
			assert.notEqual(res.status, 0, "Biome must fail on synthetic regressions");
			for (const expected of [
				"Effect.never",
				"BrowserHost.mountEffect",
				"/v1/server",
				"@alchemy.run/domain",
				"zero React",
			]) {
				assert.ok(out.includes(expected), `Expected diagnostic mentioning "${expected}", got:\n${out}`);
			}
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
