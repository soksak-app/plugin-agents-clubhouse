// Each of the spec surfaces has a key (docs/spec/plugin-ui.md#repeat, C278): the prop `key` reads the id of the element, so a row keeps its
// identity when a row is inserted, removed or moved. The ids are the ids of the entries, never the positions: a read chip has the member
// id, the summary Badges have the fixed ids `working` and `asks`, and a note has the index of its own record line, which is append-only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ConversationValue, StatusEntry } from "./conversation-status";
import { conversationRows } from "./room-view";
import { COMPOSITIONS, MEMBERS_SPEC, ROOM_SPEC } from "./room-spec";

interface EachNode {
  path: string;
  props?: Record<string, unknown>;
}

/** The Each nodes of a spec with their JSON pointers, in document order. */
function eachNodes(node: unknown, path = ""): EachNode[] {
  if (Array.isArray(node)) return node.flatMap((child, at) => eachNodes(child, `${path}[${at}]`));
  if (node === null || typeof node !== "object") return [];
  const object = node as Record<string, unknown>;
  const own = object.kind === "Each" ? [{ path, props: object.props as Record<string, unknown> | undefined }] : [];
  return [...own, ...Object.entries(object).flatMap(([name, child]) => eachNodes(child, `${path}/${name}`))];
}

/** The Each nodes that have no key of the form item:/<pointer>. */
const unkeyed = (node: unknown): string[] =>
  eachNodes(node)
    .filter((each) => typeof each.props?.key !== "string" || !/^item:\/./.test(each.props.key))
    .map((each) => each.path);

describe("the key of each Each", () => {
  it("every Each of the built ui/*.json has a key that reads the id of its element", () => {
    const files = readdirSync(join(process.cwd(), "ui")).filter((file) => file.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    const missing = files.flatMap((file) => {
      const spec = JSON.parse(readFileSync(join(process.cwd(), "ui", file), "utf8")) as unknown;
      return unkeyed(spec).map((path) => `${file} ${path}`);
    });
    expect(missing).toEqual([]);
  });

  it("every Each of the spec sources has a key", () => {
    const missing = [
      ...unkeyed(ROOM_SPEC).map((path) => `ROOM_SPEC ${path}`),
      ...unkeyed(MEMBERS_SPEC).map((path) => `MEMBERS_SPEC ${path}`),
      ...Object.entries(COMPOSITIONS).flatMap(([name, spec]) => unkeyed(spec).map((path) => `COMPOSITIONS.${name} ${path}`)),
    ];
    expect(missing).toEqual([]);
  });
});

let next = 0;
const entry = (speaker: string, text: string, more: Partial<StatusEntry> = {}): StatusEntry => ({
  record: next++,
  speaker,
  text,
  at: null,
  elapsedMs: null,
  index: null,
  sections: [],
  receivedBy: [],
  ...more,
});

/** The arrays of the rows that a Each draws: the notes of a bubble and the read chips, found in every row. */
function rowLists(rows: unknown): { name: string; items: unknown[] }[] {
  if (Array.isArray(rows)) return rows.flatMap((row) => rowLists(row));
  if (rows === null || typeof rows !== "object") return [];
  const object = rows as Record<string, unknown>;
  return ["notes", "reads"].flatMap((name) => (Array.isArray(object[name]) ? [{ name, items: object[name] as unknown[] }] : []))
    .concat(Object.values(object).flatMap((child) => (typeof child === "object" ? rowLists(child) : [])));
}

describe("the ids of the rows of a stored room", () => {
  it("every note and read chip has an id, and the ids of one list are unique", () => {
    const value: ConversationValue = {
      total: 5,
      waiting: [],
      delivery: [],
      questions: [],
      entries: [
        entry("owner", "build it"),
        entry("a", "(claim) src/one.ts", { receivedBy: ["b"] }),
        entry("a", "(claim) src/two.ts"),
        entry("a", "Done with both.", { receivedBy: ["b", "c"] }),
        entry("b", "Thanks, I read it."),
      ],
    };
    value.entries.forEach((one, at) => (one.record = at));
    const names: Record<string, string> = { a: "Alpha", b: "Beta Two", c: "Gamma" };
    const rows = conversationRows(value, ["a", "b", "c"], (id) => names[id] ?? id, "en");
    const lists = rowLists(rows);
    expect(lists.some((list) => list.name === "notes" && list.items.length > 0)).toBe(true);
    expect(lists.some((list) => list.name === "reads" && list.items.length > 0)).toBe(true);
    for (const list of lists) {
      const ids = list.items.map((item) => (item as { id?: unknown }).id);
      expect(ids.every((id) => typeof id === "string" && id.length > 0), `${list.name} rows without an id`).toBe(true);
      expect(new Set(ids).size, `${list.name} rows share an id`).toBe(ids.length);
    }
  });
});
