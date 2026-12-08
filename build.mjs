// soksak-plugin-agents-clubhouse 번들 — esbuild ESM ui/clubhouse.js (view page ui/clubhouse.html)와 ui/members.js (section page ui/members.html). plain DOM.
import { build, context } from "esbuild";
const opts = {
  entryPoints: ["src/main.ts"], bundle: true, format: "esm", platform: "browser",
  target: "es2022", define: { "process.env.NODE_ENV": '"production"' },
  external: ["@soksak/plugin-api", "@soksak/plugin-api/*"], // resolved by the view import map of the host (core docs/spec/plugins.md#view-surfaces)
  outfile: "ui/clubhouse.js", minify: false, legalComments: "none", logLevel: "info",
};
// The page of the member section, ui/members.html, a section view of the room card (C230, docs/spec/room.md#member-section).
const section = { ...opts, entryPoints: ["src/members.ts"], outfile: "ui/members.js" };
// The first start program runs in Node as the declared programs project-trust and member-start, with proper-lockfile bundled
// (docs/spec/room.md#first-start).
const tool = {
  entryPoints: ["src/bin/first-start.ts"], bundle: true, format: "esm", platform: "node", target: "node20",
  outfile: "bin/first-start.mjs", banner: { js: "#!/usr/bin/env node\nimport { createRequire } from \"node:module\"; const require = createRequire(import.meta.url);" },
  legalComments: "none", logLevel: "info",
};
if (process.argv.includes("--watch")) { for (const one of [opts, section]) await (await context(one)).watch(); console.log("[agents-clubhouse] watching …"); }
else {
  await build(opts);
  await build(section);
  await build(tool);
  const { chmodSync } = await import("node:fs");
  chmodSync("bin/first-start.mjs", 0o755);
  console.log("[agents-clubhouse] built ui/clubhouse.js, ui/members.js and bin/first-start.mjs");
}
