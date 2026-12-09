// Bundles alto into dist/cli.js, so the published package runs on plain node without tsx.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build, type Plugin } from "esbuild";

// Ink imports react-devtools-core only when DEV=true, and it isn't a dependency. Bundling hoists the import, so stub it.
const noDevtools: Plugin = {
  name: "no-devtools",
  setup(b) {
    b.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: "react-devtools-core", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default {};" }));
  },
};

const { metafile } = await build({
  entryPoints: ["src/cli.tsx"],
  outfile: "dist/cli.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20.12",
  jsx: "automatic",
  plugins: [noDevtools],
  // Bundled CJS deps (e.g. ajv) call require(); ESM output has none, so give them one.
  banner: { js: 'import { createRequire as __altoRequire } from "node:module"; const require = __altoRequire(import.meta.url);' },
  // Keeps in-source notices (React's @license). Packages whose license is only a file are covered below.
  legalComments: "eof",
  metafile: true,
  logLevel: "info",
});

// Every bundled package's LICENSE (and NOTICE), e.g. Apache-2.0 for human-signals, which has no in-source comment.
const pkgDirs = new Set<string>();
for (const input of Object.keys(metafile.inputs)) {
  const m = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (m) pkgDirs.add(m[1]);
}
const sections = [...pkgDirs].sort().map((dir) => {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|notice)/i.test(f)).sort();
  const text = files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
  return `${pkg.name}@${pkg.version} (${pkg.license ?? "see text"})\n\n${text || "No license file in package."}`;
});
const out = join(dirname("dist/cli.js"), "THIRD_PARTY_LICENSES.txt");
writeFileSync(out, `Third-party software bundled in dist/cli.js\n\n${sections.join(`\n\n${"-".repeat(72)}\n\n`)}\n`);
console.log(`  ${out}  ${pkgDirs.size} packages`);
