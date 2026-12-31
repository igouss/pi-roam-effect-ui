// Executable Architecture Fitness Functions enforcing repository-wide structural
// invariants on every `npm test`:
// 1. Module & facet runtime dependency DAG (zero cycles, zero `@alchemy.run/domain`
//    or `/server` leaks into web/worker/plugins, strict facet isolation)
// 2. Banned constructs, zero `.tsx`, zero implicit module-scope `let`, zero parked
//    `Effect.never` fibers, and CSP / zero-loopback invariants
// 3. File byte budget (`< 19,500` B), fast `--test-timeout`, and `kebab-case` tool verbs
// 4. 100% live vs. test-double service key parity & zero `.dispose()` on web services

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { DEVTOOLS_TOOL_VERBS } from "../plugins/effect-ui-devtools/worker.ts";
import { PiChord } from "../src/chord.ts";
import { createHostTier } from "../src/platform.ts";
import { createPortalRegistry, PortalRegistry } from "../src/portal.ts";
import { PiConnection } from "../src/services/connection.ts";
import { PiPaneVisibility, PiViewport } from "../src/services/environment.ts";
import { PiI18n } from "../src/services/i18n.ts";
import { PiLinks } from "../src/services/links.ts";
import { DebugSinkHub } from "../src/services/logging.ts";
import { PiRoute } from "../src/services/route.ts";
import { PiSlots } from "../src/services/slots.ts";
import { PiTheme } from "../src/services/theme.ts";
import {
	makeTestPiHost,
	makeTestPiLayer,
	makeTestPiLinks,
	makeTestPiPaneVisibility,
	makeTestPiRoute,
} from "../src/testing/index.ts";
import { domainThingToolVerbs } from "../src/worker/index.ts";

const ROOT = resolve(".");
const MAX_FILE_BYTES = 19_500;
const KEBAB_VERB_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function collectFiles(dir: string, predicate: (path: string) => boolean): string[] {
	const out: string[] = [];
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...collectFiles(full, predicate));
		} else if (predicate(full)) {
			out.push(full);
		}
	}
	return out;
}

const stripComments = (source: string): string =>
	source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

const isTypeOnlyClause = (clause: string): boolean => {
	const trimmed = clause.trim();
	if (trimmed.length === 0) return true;
	const braceMatch = trimmed.match(/^\{([\s\S]*)\}$/);
	if (braceMatch === null) return false;
	const parts = braceMatch[1]!
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	return parts.length > 0 && parts.every((part) => /^type\s+/.test(part));
};

/**
 * Extracts runtime (non-type-only) ES module specifiers from TypeScript source.
 * Distinguishes `import type ...`, `export type ...`, and `{ type Foo }` clauses
 * from real runtime imports that affect Chord `buildFacet` bundling.
 */
function extractRuntimeImports(source: string): string[] {
	const clean = stripComments(source);
	const specs: string[] = [];

	const fromRe = /\b(import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
	for (let m = fromRe.exec(clean); m !== null; m = fromRe.exec(clean)) {
		const clause = m[2]!.trim();
		const spec = m[3]!;
		if (clause.startsWith("*") || !isTypeOnlyClause(clause)) {
			specs.push(spec);
		}
	}

	const sideEffectRe = /(?:^|;|\n)\s*import\s+["']([^"']+)["']/g;
	for (let m = sideEffectRe.exec(clean); m !== null; m = sideEffectRe.exec(clean)) {
		specs.push(m[1]!);
	}

	return specs;
}

function resolveLocalModule(fromFile: string, specifier: string): string | undefined {
	if (!specifier.startsWith(".")) return undefined;
	const base = resolve(dirname(fromFile), specifier);
	if (existsSync(base) && statSync(base).isFile()) return base;
	if (existsSync(`${base}.ts`)) return `${base}.ts`;
	if (existsSync(join(base, "index.ts"))) return join(base, "index.ts");
	return undefined;
}

function transitiveClosure(entryFiles: ReadonlyArray<string>): {
	readonly files: Set<string>;
	readonly externalSpecs: Set<string>;
} {
	const files = new Set<string>();
	const externalSpecs = new Set<string>();
	const queue = entryFiles.map((f) => resolve(f));
	while (queue.length > 0) {
		const current = queue.pop()!;
		if (files.has(current) || !existsSync(current)) continue;
		files.add(current);
		const imports = extractRuntimeImports(readFileSync(current, "utf8"));
		for (const spec of imports) {
			if (spec.startsWith(".")) {
				const target = resolveLocalModule(current, spec);
				if (target !== undefined && !files.has(target)) {
					queue.push(target);
				}
			} else {
				externalSpecs.add(spec);
			}
		}
	}
	return { files, externalSpecs };
}

function findRuntimeCycles(srcFiles: ReadonlyArray<string>): string[][] {
	const fileSet = new Set(srcFiles.map((f) => resolve(f)));
	const adj = new Map<string, string[]>();
	for (const file of fileSet) {
		const deps: string[] = [];
		for (const spec of extractRuntimeImports(readFileSync(file, "utf8"))) {
			const target = resolveLocalModule(file, spec);
			if (target !== undefined && fileSet.has(target)) {
				deps.push(target);
			}
		}
		adj.set(file, deps);
	}

	const color = new Map<string, 0 | 1 | 2>();
	const stack: string[] = [];
	const cycles: string[][] = [];

	const dfs = (node: string): void => {
		color.set(node, 1);
		stack.push(node);
		for (const next of adj.get(node) ?? []) {
			const state = color.get(next) ?? 0;
			if (state === 1) {
				const idx = stack.indexOf(next);
				cycles.push([...stack.slice(idx), next].map((p) => relative(ROOT, p)));
			} else if (state === 0) {
				dfs(next);
			}
		}
		stack.pop();
		color.set(node, 2);
	};

	for (const file of fileSet) {
		if ((color.get(file) ?? 0) === 0) dfs(file);
	}
	return cycles;
}

describe("Architecture Fitness — Module DAG & Facet Boundaries", () => {
	const srcTsFiles = collectFiles(resolve("src"), (p) => p.endsWith(".ts"));

	it("keeps src/** free of circular runtime dependencies", () => {
		const cycles = findRuntimeCycles(srcTsFiles);
		assert.deepEqual(
			cycles,
			[],
			`Circular runtime imports detected:\n${cycles.map((c) => c.join(" -> ")).join("\n")}`,
		);
	});

	it("keeps web, worker, plugins, and pure domain leaf modules free of @alchemy.run/domain & /server runtime imports", () => {
		const forbiddenInBrowserAndWorker = [
			"src/web/index.ts",
			"src/worker/index.ts",
			"src/domain/types.ts",
			"src/domain/predict.ts",
			"src/domain/codecs.ts",
			"plugins/effect-ui/web.ts",
			"plugins/effect-ui/contract.web.ts",
			"plugins/effect-ui-devtools/web.ts",
			"plugins/effect-ui-devtools/worker.ts",
		];

		for (const entry of forbiddenInBrowserAndWorker) {
			const { externalSpecs } = transitiveClosure([entry]);
			const bad = [...externalSpecs].filter(
				(spec) => spec.startsWith("@alchemy.run/domain") || spec === "@earendil-works/pi-roam/v1/server",
			);
			assert.deepEqual(bad, [], `${entry} transitively runtime-imports forbidden packages: ${bad.join(", ")}`);
		}
	});

	it("enforces strict facet isolation across server, worker, and web modules", () => {
		const serverFiles = [
			...collectFiles(resolve("src/server"), (p) => p.endsWith(".ts")),
			resolve("plugins/effect-ui-devtools/server.ts"),
		];
		const workerFiles = [
			...collectFiles(resolve("src/worker"), (p) => p.endsWith(".ts")),
			resolve("plugins/effect-ui-devtools/worker.ts"),
		];
		const webFiles = [
			...collectFiles(resolve("src/web"), (p) => p.endsWith(".ts")),
			resolve("plugins/effect-ui/web.ts"),
			resolve("plugins/effect-ui/contract.web.ts"),
			resolve("plugins/effect-ui-devtools/web.ts"),
		];

		for (const file of serverFiles) {
			const specs = extractRuntimeImports(readFileSync(file, "utf8"));
			const bad = specs.filter(
				(s) =>
					s === "@earendil-works/pi-roam/v1/web" ||
					s === "@earendil-works/pi-roam/v1/web/kit" ||
					s === "@earendil-works/pi-roam/v1/worker" ||
					s === "react" ||
					s === "react-dom",
			);
			assert.deepEqual(bad, [], `Server file ${relative(ROOT, file)} imports non-server modules: ${bad.join(", ")}`);
		}

		for (const file of workerFiles) {
			const specs = extractRuntimeImports(readFileSync(file, "utf8"));
			const bad = specs.filter(
				(s) =>
					s === "@earendil-works/pi-roam/v1/web" ||
					s === "@earendil-works/pi-roam/v1/web/kit" ||
					s === "@earendil-works/pi-roam/v1/server" ||
					s === "react" ||
					s === "react-dom",
			);
			assert.deepEqual(bad, [], `Worker file ${relative(ROOT, file)} imports non-worker modules: ${bad.join(", ")}`);
		}

		for (const file of webFiles) {
			const specs = extractRuntimeImports(readFileSync(file, "utf8"));
			const bad = specs.filter(
				(s) => s === "@earendil-works/pi-roam/v1/server" || s === "@earendil-works/pi-roam/v1/worker",
			);
			assert.deepEqual(bad, [], `Web file ${relative(ROOT, file)} imports server/worker modules: ${bad.join(", ")}`);
		}
	});
});

describe("Architecture Fitness — Banned Constructs, CSP, Implicit State & Budgets", () => {
	const codeFiles = [
		...collectFiles(resolve("src"), (p) => p.endsWith(".ts") || p.endsWith(".tsx")),
		...collectFiles(resolve("plugins"), (p) => p.endsWith(".ts") || p.endsWith(".tsx")),
	];
	const exampleFiles = collectFiles(resolve("examples"), (p) => p.endsWith(".ts") || p.endsWith(".tsx"));
	const testFiles = collectFiles(resolve("test"), (p) => p.endsWith(".ts") || p.endsWith(".tsx"));

	it("forbids .tsx files, banned barrel/chord imports, CSP violations, module-scope let, and Effect.never", () => {
		const tsx = [...codeFiles, ...exampleFiles, ...testFiles].filter((p) => p.endsWith(".tsx"));
		assert.deepEqual(tsx, [], `Unexpected .tsx files: ${tsx.map((p) => relative(ROOT, p)).join(", ")}`);

		const bannedExact = new Set([
			"effect",
			"effect/ConfigProvider",
			"effect/ui/kit",
			"@alchemy.run/domain",
			"@alchemy.run/domain/Model",
			"@effect/ui-devtools/DevTools",
		]);

		for (const file of [...codeFiles, ...exampleFiles]) {
			const raw = readFileSync(file, "utf8");
			const rel = relative(ROOT, file);
			const specs = extractRuntimeImports(raw);
			for (const spec of specs) {
				assert.equal(spec.startsWith("@earendil-works/chord"), false, `${rel} directly imports ${spec}`);
				assert.equal(bannedExact.has(spec), false, `${rel} imports banned barrel/module "${spec}"`);
			}
			const clean = stripComments(raw);
			assert.equal(clean.includes("127.0.0.1:4774"), false, `${rel} references forbidden loopback 127.0.0.1:4774`);
			assert.equal(clean.includes("localhost:4774"), false, `${rel} references forbidden loopback localhost:4774`);
			assert.equal(/\bsrcdoc\b/.test(clean), false, `${rel} uses forbidden iframe srcdoc`);
		}

		for (const file of codeFiles) {
			const clean = stripComments(readFileSync(file, "utf8"));
			const rel = relative(ROOT, file);
			assert.equal(/^let\s+/m.test(clean), false, `${rel} declares module-scope mutable let`);
			assert.equal(/\bEffect\.never\b/.test(clean), false, `${rel} uses parked Effect.never`);
		}
	});

	it("enforces < 19,500 B file cap, fast test timeout, and strictly kebab-case worker tool verbs", () => {
		const checkedDirs = ["src", "plugins", "examples", "test", "docs", "lint"];
		const oversized: string[] = [];
		for (const dir of checkedDirs) {
			for (const file of collectFiles(resolve(dir), () => true)) {
				const size = statSync(file).size;
				if (size >= MAX_FILE_BYTES) {
					oversized.push(`${relative(ROOT, file)} (${size} B)`);
				}
			}
		}
		assert.deepEqual(oversized, [], `Files exceeding ${MAX_FILE_BYTES} B cap:\n${oversized.join("\n")}`);

		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { readonly scripts: { readonly test: string } };
		const timeoutMatch = pkg.scripts.test.match(/--test-timeout=(\d+)/);
		assert.ok(timeoutMatch !== null, "package.json scripts.test must specify --test-timeout=<ms>");
		const timeoutMs = Number(timeoutMatch[1]);
		assert.ok(
			timeoutMs >= 1_000 && timeoutMs <= 15_000,
			`scripts.test timeout must be 1000..15000ms, got ${timeoutMs}ms`,
		);

		for (const verb of [...DEVTOOLS_TOOL_VERBS, ...domainThingToolVerbs(SmokeDoc)]) {
			assert.match(verb, KEBAB_VERB_RE, `Tool verb "${verb}" must be strictly kebab-case`);
		}
	});
});

describe("Architecture Fitness — Live vs Test-Double Service Parity", () => {
	it("matches service keys 100% and forbids .dispose() on consumer-facing Effect services", async () => {
		const host = makeTestPiHost();
		const tier = createHostTier(host.host as never);
		const testPi = makeTestPiLayer();
		const scope = Effect.runSync(Scope.make());
		try {
			const liveCtx = await Effect.runPromise(Layer.buildWithScope(tier.layer, scope));
			const mockCtx = await Effect.runPromise(Layer.buildWithScope(testPi.layer, scope));

			const pairs: ReadonlyArray<readonly [string, object, object]> = [
				["PiChord", Context.get(liveCtx, PiChord), Context.get(mockCtx, PiChord)],
				["PiI18n", Context.get(liveCtx, PiI18n), Context.get(mockCtx, PiI18n)],
				["PiTheme", Context.get(liveCtx, PiTheme), Context.get(mockCtx, PiTheme)],
				["PiConnection", Context.get(liveCtx, PiConnection), Context.get(mockCtx, PiConnection)],
				["PiViewport", Context.get(liveCtx, PiViewport), Context.get(mockCtx, PiViewport)],
				["PiSlots", Context.get(liveCtx, PiSlots), Context.get(mockCtx, PiSlots)],
				["DebugSinkHub", Context.get(liveCtx, DebugSinkHub), Context.get(mockCtx, DebugSinkHub)],
			];

			for (const [name, liveSvc, mockSvc] of pairs) {
				assert.equal("dispose" in liveSvc, false, `${name} (live) must not expose .dispose()`);
				assert.equal("dispose" in mockSvc, false, `${name} (mock) must not expose .dispose()`);
				assert.deepEqual(
					Object.keys(liveSvc).sort(),
					Object.keys(mockSvc).sort(),
					`${name} live vs mock key mismatch`,
				);
			}

			// Verify island-only services also expose zero .dispose() and full test doubles.
			const extraServices: ReadonlyArray<readonly [string, object]> = [
				["PiPaneVisibility", makeTestPiPaneVisibility(true, testPi.atomRegistry, scope).service],
				["PiLinks", makeTestPiLinks().service],
				["PiRoute", makeTestPiRoute("home", testPi.atomRegistry, scope).service],
				["PortalRegistry", createPortalRegistry()],
			];
			for (const [name, svc] of extraServices) {
				assert.equal("dispose" in svc, false, `${name} must not expose .dispose()`);
			}
			void PortalRegistry;
			void PiLinks;
			void PiRoute;
			void PiPaneVisibility;
		} finally {
			await Effect.runPromise(Scope.close(scope, Exit.void));
			testPi.dispose();
			tier.dispose();
		}
	});
});
