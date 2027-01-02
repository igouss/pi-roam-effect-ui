#!/usr/bin/env node
// Mechanical architecture fitness checker for Pi Roam Effect UI plugins.
// Runs in pure Node.js (zero external binaries) so it works identically on NixOS,
// Linux, macOS, and CI.
//
// Enforces:
//   1. Local `file:` dependency freshness (prevents stale `node_modules/igouss-effect-ui`
//      and cross-bundle `EffectUiHost` skew after `npm install --ignore-scripts --install-links`).
//   2. Effect UI authoring invariants:
//      - Zero `.tsx` files
//      - `ev.value` (InputPayload), never `ev.target.value`, in `.on("input"|"change", ...)`
//      - Zero-arg `UiSchema.TaggedEnum` variants called as `Msg.Variant()`, never `Msg.Variant({})`
//      - Fail-closed capability checks (never `.can.<tick> !== false` or `=== false`)
//      - No forbidden root barrel imports (`effect`, `effect/ui/kit`, `@effect/ui-devtools/DevTools`, etc.)

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".cache"]);

const FORBIDDEN_IMPORTS = new Map([
	["effect", 'Import direct Effect subpaths (e.g. "effect/Effect", "effect/Schema") instead of root "effect".'],
	["effect/ConfigProvider", 'Do not import "effect/ConfigProvider" in facets (uses import.meta).'],
	["effect/ui/kit", 'Import direct subpaths (e.g. "effect/ui/kit/Button") instead of "effect/ui/kit".'],
	["@alchemy.run/domain", 'Import Chord-safe subpaths via "igouss-effect-ui/domain" instead of "@alchemy.run/domain".'],
	["@alchemy.run/domain/Model", 'Do not import "@alchemy.run/domain/Model" in facets (pulls in ConfigProvider).'],
	["@effect/ui-devtools/DevTools", 'Do not import "@effect/ui-devtools/DevTools" (CSP violation). Use "@effect/ui-devtools/Inspector".'],
	["@earendil-works/chord", 'Import Chord APIs from "@earendil-works/pi-roam/v1*" instead of "@earendil-works/chord".'],
]);

const sha256File = (filePath) => {
	const hash = createHash("sha256");
	hash.update(readFileSync(filePath));
	return hash.digest("hex");
};

const walkFiles = (rootDir, currentDir = rootDir, out = []) => {
	if (!existsSync(currentDir)) return out;
	const entries = readdirSync(currentDir, { withFileTypes: true });
	for (const entry of entries) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = join(currentDir, entry.name);
		if (entry.isDirectory()) {
			walkFiles(rootDir, full, out);
		} else if (entry.isFile()) {
			out.push(relative(rootDir, full));
		}
	}
	return out;
};

const collectPublishedFiles = (pkgDir) => {
	const pkgJsonPath = join(pkgDir, "package.json");
	if (!existsSync(pkgJsonPath)) return [];
	const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
	const candidates = Array.isArray(pkg.files) && pkg.files.length > 0 ? [...pkg.files, "package.json"] : ["src", "plugins", "package.json"];
	const seen = new Set();
	for (const entry of candidates) {
		const target = join(pkgDir, entry);
		if (!existsSync(target)) continue;
		const st = statSync(target);
		if (st.isDirectory()) {
			for (const rel of walkFiles(pkgDir, target)) {
				if (!rel.endsWith(".tsbuildinfo")) seen.add(rel);
			}
		} else if (st.isFile()) {
			seen.add(relative(pkgDir, target));
		}
	}
	return [...seen].sort();
};

export const checkFileLinks = (pluginDir) => {
	const issues = [];
	const pkgJsonPath = join(pluginDir, "package.json");
	if (!existsSync(pkgJsonPath)) return issues;

	const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
	const allDeps = {
		...(pkg.dependencies ?? {}),
		...(pkg.devDependencies ?? {}),
	};

	for (const [depName, spec] of Object.entries(allDeps)) {
		if (typeof spec !== "string" || !spec.startsWith("file:")) continue;
		const sourceDir = resolve(pluginDir, spec.slice("file:".length));
		const installedDir = join(pluginDir, "node_modules", depName);

		if (!existsSync(sourceDir)) {
			issues.push({
				rule: "file-link-freshness",
				file: "package.json",
				message: `Local file: dependency "${depName}" points to missing path ${sourceDir}.`,
			});
			continue;
		}
		if (!existsSync(installedDir)) {
			issues.push({
				rule: "file-link-freshness",
				file: "package.json",
				message: `Local file: dependency "${depName}" is not installed in node_modules/${depName}. Fix: rm -rf node_modules/${depName} && npm install --ignore-scripts --install-links`,
			});
			continue;
		}

		// If npm created a symlink pointing directly to sourceDir, files are identical by definition.
		const installedStat = lstatSync(installedDir);
		if (installedStat.isSymbolicLink() && resolve(installedDir) === sourceDir) {
			continue;
		}

		const sourceFiles = collectPublishedFiles(sourceDir);
		const staleFiles = [];
		for (const rel of sourceFiles) {
			const srcFile = join(sourceDir, rel);
			const dstFile = join(installedDir, rel);
			if (!existsSync(dstFile)) {
				staleFiles.push(`${rel} (missing in node_modules)`);
			} else if (sha256File(srcFile) !== sha256File(dstFile)) {
				staleFiles.push(`${rel} (content differs)`);
			}
		}

		if (staleFiles.length > 0) {
			const preview = staleFiles.slice(0, 6).join(", ");
			const more = staleFiles.length > 6 ? ` (+${staleFiles.length - 6} more)` : "";
			issues.push({
				rule: "file-link-freshness",
				file: `node_modules/${depName}`,
				message: `Stale local file: copy for "${depName}" (${preview}${more}). Fix: rm -rf node_modules/${depName} && npm install --ignore-scripts --install-links`,
			});
		}
	}

	return issues;
};

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

export const checkSourceFitness = (pluginDir) => {
	const issues = [];
	const allFiles = walkFiles(pluginDir);

	for (const rel of allFiles) {
		// Skip tests, scripts, and docs when checking runtime facet source rules.
		if (rel.startsWith("test/") || rel.startsWith("scripts/") || rel.startsWith("docs/")) {
			continue;
		}
		const ext = extname(rel);
		if (ext === ".tsx") {
			issues.push({
				rule: "no-tsx",
				file: rel,
				line: 1,
				message: "Zero .tsx files allowed in Pi Roam Effect UI plugins; author pure .ts Effect UI views.",
			});
			continue;
		}
		if (ext !== ".ts") continue;

		const full = join(pluginDir, rel);
		const content = readFileSync(full, "utf8");

		// 1. Forbidden barrel imports
		const importRe = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/g;
		for (const m of content.matchAll(importRe)) {
			const spec = m[1];
			const msg = FORBIDDEN_IMPORTS.get(spec);
			if (msg) {
				issues.push({
					rule: "no-forbidden-import",
					file: rel,
					line: lineOf(content, m.index ?? 0),
					message: msg,
				});
			}
		}

		// 2. Effect UI InputPayload: `.on("input" | "change", (ev) => ... ev.target.value ...)`
		const inputHandlerRe = /\.on\(\s*["'](?:input|change)["']\s*,\s*\(\s*([A-Za-z_$][\w$]*)\s*(?::[^)]*)?\)\s*=>/g;
		for (const m of content.matchAll(inputHandlerRe)) {
			const param = m[1];
			const startIdx = (m.index ?? 0) + m[0].length;
			const snippet = content.slice(startIdx, startIdx + 240);
			const badTarget = new RegExp(`\\b${param}\\.target\\.value\\b`);
			if (badTarget.test(snippet)) {
				issues.push({
					rule: "effect-ui-input-payload",
					file: rel,
					line: lineOf(content, m.index ?? 0),
					message: `Effect UI InputPayload exposes ${param}.value directly, not ${param}.target.value.`,
				});
			}
		}

		// 3. Zero-arg UiSchema.TaggedEnum variant called with `{}` instead of `()`
		const enumRe = /const\s+([A-Za-z_$][\w$]*)\s*=\s*UiSchema\.TaggedEnum\(\s*\{([\s\S]*?)\}\s*\)/g;
		for (const m of content.matchAll(enumRe)) {
			const enumName = m[1];
			const body = m[2];
			const zeroArgVariants = [];
			const variantRe = /([A-Za-z_$][\w$]*)\s*:\s*\{\s*\}/g;
			for (const vm of body.matchAll(variantRe)) {
				zeroArgVariants.push(vm[1]);
			}
			for (const variant of zeroArgVariants) {
				const badCallRe = new RegExp(`\\b${enumName}\\.${variant}\\(\\s*\\{\\s*\\}\\s*\\)`, "g");
				for (const cm of content.matchAll(badCallRe)) {
					issues.push({
						rule: "effect-ui-zero-arg-enum",
						file: rel,
						line: lineOf(content, cm.index ?? 0),
						message: `Zero-arg UiSchema.TaggedEnum variant must be called as ${enumName}.${variant}(), not ${enumName}.${variant}({}).`,
					});
				}
			}
		}

		// 4. Fail-open capability checks (.can.<tick> !== false or === false)
		const failOpenRe = /\.can\.[A-Za-z_$][\w$]*\s*(?:!==|===)\s*false\b/g;
		for (const m of content.matchAll(failOpenRe)) {
			issues.push({
				rule: "fail-closed-capability",
				file: rel,
				line: lineOf(content, m.index ?? 0),
				message: "Capability checks must be fail-closed (.can.<tick> === true or !== true), never !== false / === false.",
			});
		}
	}

	return issues;
};

export const checkPluginFitness = (pluginDir) => {
	const dir = resolve(pluginDir);
	return [...checkFileLinks(dir), ...checkSourceFitness(dir)];
};

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
	const targetDir = resolve(process.argv[2] ?? ".");
	const issues = checkPluginFitness(targetDir);
	if (issues.length === 0) {
		console.log(`[fitness] PASS: ${targetDir} (file: links fresh, Effect UI invariants clean)`);
		process.exit(0);
	}
	console.error(`[fitness] FAIL: ${issues.length} architecture fitness issue(s) in ${targetDir}:`);
	for (const issue of issues) {
		const loc = issue.line ? `${issue.file}:${issue.line}` : issue.file;
		console.error(`  - [${issue.rule}] ${loc}: ${issue.message}`);
	}
	process.exit(1);
}
