// soksak-plugin-agents-clubhouse 번들 — esbuild 단일 ESM ui/clubhouse.js (view page ui/clubhouse.html). plain DOM.
import { build, context } from "esbuild";
const opts = {
  entryPoints: ["src/main.ts"], bundle: true, format: "esm", platform: "browser",
  target: "es2022", define: { "process.env.NODE_ENV": '"production"' },
  external: ["@soksak/plugin-api", "@soksak/plugin-api/*"], // resolved by the view import map of the host (core docs/spec/plugins.md#view-surfaces)
  outfile: "ui/clubhouse.js", minify: false, legalComments: "none", logLevel: "info",
};
// The first start program runs in Node as the declared programs project-trust and member-start, with proper-lockfile bundled
// (docs/spec/room.md#first-start).
const tool = {
  entryPoints: ["src/bin/first-start.ts"], bundle: true, format: "esm", platform: "node", target: "node20",
  outfile: "bin/first-start.mjs", banner: { js: "#!/usr/bin/env node\nimport { createRequire } from \"node:module\"; const require = createRequire(import.meta.url);" },
  legalComments: "none", logLevel: "info",
};
// The service of the room spec surfaces (ui/service.html), whose tree is ui/room.json (src/room/room-spec.ts).
const service = { ...opts, entryPoints: ["src/service.ts"], outfile: "ui/service.js" };
if (process.argv.includes("--watch")) { const c = await context(opts); await c.watch(); console.log("[agents-clubhouse] watching …"); }
else {
  await build(opts);
  await build(service);
  const { writeFileSync } = await import("node:fs");
  const { ROOM_SPEC } = await import("./src/room/room-spec.ts");
  writeFileSync("ui/room.json", `${JSON.stringify(ROOM_SPEC, null, 2)}\n`);
  await build(tool);
  const { chmodSync } = await import("node:fs");
  chmodSync("bin/first-start.mjs", 0o755);
  console.log("[agents-clubhouse] built ui/clubhouse.js and bin/first-start.mjs");
}
