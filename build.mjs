// soksak-plugin-agents-clubhouse 번들 — esbuild ESM ui/service.js (service page ui/service.html), which serves the spec surfaces room of
// ui/room.json (src/room/room-spec.ts) and members of ui/members.json (MEMBERS_SPEC of the same file), the member section of the room card
// (C205, C230). Core draws both; no page of the plugin draws anything.
import { build, context } from "esbuild";
const service = {
  entryPoints: ["src/service.ts"], bundle: true, format: "esm", platform: "browser",
  target: "es2022", define: { "process.env.NODE_ENV": '"production"' },
  external: ["@soksak/plugin-api", "@soksak/plugin-api/*"], // resolved by the view import map of the host (core docs/spec/plugins.md#view-surfaces)
  outfile: "ui/service.js", minify: false, legalComments: "none", logLevel: "info",
};
// The first start program runs in Node as the declared programs project-trust and member-start, with proper-lockfile bundled
// (docs/spec/room.md#first-start).
const tool = {
  entryPoints: ["src/bin/first-start.ts"], bundle: true, format: "esm", platform: "node", target: "node20",
  outfile: "bin/first-start.mjs", banner: { js: "#!/usr/bin/env node\nimport { createRequire } from \"node:module\"; const require = createRequire(import.meta.url);" },
  legalComments: "none", logLevel: "info",
};
if (process.argv.includes("--watch")) { await (await context(service)).watch(); console.log("[agents-clubhouse] watching …"); }
else {
  await build(service);
  const { writeFileSync, chmodSync } = await import("node:fs");
  const { COMPOSITIONS, MEMBERS_SPEC, ROOM_SPEC } = await import("./src/room/room-spec.ts");
  writeFileSync("ui/room.json", `${JSON.stringify(ROOM_SPEC, null, 2)}\n`);
  writeFileSync("ui/members.json", `${JSON.stringify(MEMBERS_SPEC, null, 2)}\n`);
  // The names of the room compositions, which the component inventory of core pins (F1987-6.94).
  writeFileSync("ui/compositions.json", `${JSON.stringify({ compositions: Object.keys(COMPOSITIONS).sort() }, null, 2)}\n`);
  await build(tool);
  chmodSync("bin/first-start.mjs", 0o755);
  console.log("[agents-clubhouse] built ui/service.js, ui/room.json, ui/members.json, ui/compositions.json and bin/first-start.mjs");
}
