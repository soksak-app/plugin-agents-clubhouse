// The service side of the room as a spec surface (src/room/room-ui.ts) and its tree (src/room/room-spec.ts): every slot of the tree
// reads a member that the state or the rows of its list hold, ui.state carries the whole windows, and ui.patch carries only what changed.
import { describe, expect, it } from "vitest";
import { ROOM_SPEC } from "./room-spec";
import { LIST_NAMES, roomUiLists, uiOps, uiPatch, uiState, type RoomUiView } from "./room-ui";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";
import type { StatusEntry } from "./conversation-status";

const entry = (speaker: string, text: string, sections: StatusEntry["sections"] = []): StatusEntry => ({ speaker, text, at: null, elapsedMs: null, index: null, sections, receivedBy: [] });
const names = (id: string): string => ({ a: "Alpha" })[id] ?? id;

function view(entries: StatusEntry[], unseen = 0): RoomUiView {
  const value = { entries, waiting: [{ member: "a", session: "s", step: "turn" as const, program: "working" as const }], delivery: [], questions: [{ member: "a", session: "s", rows: ["?"], choices: ["yes"] }] };
  return {
    state: {
      header: { title: "room", transport: "ready", transportShown: false, folded: false, unfolded: true, foldLabel: "fold", group: "g", groups: [{ value: "g", label: "G" }] },
      composer: { hint: "say", disabled: false, busy: false, stopEnabled: false, mood: "", moods: [{ value: "", label: "-" }], sendLabel: "send", stopLabel: "stop" },
      follow: { unseen, label: `${unseen} new` },
      mention: { open: false },
      lang: "en",
    },
    lists: roomUiLists({
      members: memberCards([{ id: "a", name: "Alpha", leader: true }], () => true, new Set(), () => null, "en"),
      conversation: conversationRows(value, ["a"], names, "en"),
      waiting: waitRows(value, names, "en"),
      questions: questionRows(value, names, "en"),
      mentions: ["Alpha"],
    }),
  };
}

const read = (value: unknown, pointer: string): unknown =>
  pointer.split("/").slice(1).reduce<unknown>((at, part) => (at !== null && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined), value);

/** Each slot of the tree with the list whose rows it reads, null for the state. */
function slots(node: unknown, list: string | null, found: { list: string | null; pointer: string }[] = []): typeof found {
  if (typeof node === "string") {
    if (node.startsWith("item:/")) found.push({ list, pointer: node.slice(5) });
    else if (node.startsWith("/")) found.push({ list: null, pointer: node });
  } else if (Array.isArray(node)) for (const each of node) slots(each, list, found);
  else if (node !== null && typeof node === "object") {
    const record = node as Record<string, unknown>;
    for (const [name, member] of Object.entries(record)) {
      const each = record.kind === "Each" ? ((record.props as Record<string, string>).items.slice(5)) : null;
      const inner = name === "item" && record.kind === "List" ? (record.id as string)
        : name === "item" && each !== null ? `${list}:${each}`
        : name === "item" && record.list !== undefined ? (record.list as string) : list;
      slots(member, inner, found);
    }
  }
  return found;
}

describe("the room tree", () => {
  it("reads only members that the state or the rows of its list hold", () => {
    const shown = view([entry("owner", "go"), entry("a", "(claim) src/x.ts"), entry("a", "done", [{ to: "owner", text: "yes" }]), entry("clubhouse", "settled")]);
    const found = slots(ROOM_SPEC, null);
    expect(found.length).toBeGreaterThan(20);
    for (const { list, pointer } of found) {
      if (list === null) {
        expect(read(shown.state, pointer), pointer).not.toBeUndefined();
        continue;
      }
      const [name, array] = list.split(":");
      expect(LIST_NAMES as readonly string[], list).toContain(name);
      const listed = shown.lists[name as (typeof LIST_NAMES)[number]];
      // An Each reads the elements of an array of a row.
      const rows = array === undefined ? listed : listed.flatMap((row) => ((read(row.value, array) as unknown[] | undefined) ?? []).map((value) => ({ value })));
      // A slot of a case of a Switch reads only the rows of that case, so one row of the list that holds the member is enough.
      expect(rows.some((row) => read(row.value, pointer) !== undefined), `${list} ${pointer}`).toBe(true);
    }
  });
});

describe("ui.state and ui.patch", () => {
  it("sends the whole window of each list with ui.state", () => {
    const message = uiState("tab-1", 1, view([entry("owner", "go")]));
    expect(Object.keys(message.lists)).toEqual([...LIST_NAMES]);
    expect(message.lists.conversation).toMatchObject({ length: 1, from: 0 });
  });

  it("appends a conversation line as one rows.insert and gives no patch for an equal view", () => {
    const before = view([entry("owner", "go")]);
    const after = view([entry("owner", "go"), entry("a", "done")]);
    expect(uiOps(before, after)).toEqual([{ op: "rows.insert", list: "conversation", at: 1, rows: after.lists.conversation.slice(1) }]);
    expect(uiPatch("tab-1", 3, before, view([entry("owner", "go")]))).toBeNull();
    expect(uiPatch("tab-1", 3, before, after)).toMatchObject({ surface: "tab-1", base: 3, revision: 4 });
  });

  it("replaces a changed member of the state and sets a changed row in place", () => {
    const before = view([entry("owner", "go")]);
    const after = view([entry("owner", "go!")], 2);
    expect(uiOps(before, after)).toEqual([
      { op: "replace", path: "/follow", value: { unseen: 2, label: "2 new" } },
      { op: "rows.set", list: "conversation", key: "entry-0", value: after.lists.conversation[0].value },
    ]);
  });
});

describe("ui/room.json", () => {
  it("draws the text of a bubble and of each section as RichText blocks on the accent of the owner (C266)", () => {
    const json = JSON.stringify(ROOM_SPEC);
    expect(json).toContain('{"kind":"RichText","props":{"blocks":"item:/blocks","onAccent":"item:/owner"}}');
    expect(json).not.toContain('{"text":"item:/text","wrap":"pre"}');
  });

  it("draws the time of a line as an ElapsedText of the form time in the language of the room, and the waiting counter from the start of the wait (C199)", () => {
    const json = JSON.stringify(ROOM_SPEC);
    // The first hour counts as 5s, 1m 5s; then HH:mm on the day of the start, the date on another day (core spec-renderer.md#generic-kinds).
    const lineTime = '{"kind":"ElapsedText","props":{"start":"item:/at","form":"time","lang":"/lang","tone":"muted"},"when":{"not":{"empty":"item:/at"}}}';
    expect(json.split(lineTime).length - 1).toBe(2);
    expect(json).not.toContain('{"start":"item:/at","tone":"muted"}');
    expect(json).toContain('{"kind":"ElapsedText","props":{"start":"item:/start","prefix":{"format":"{text} · ","values":{"text":"item:/text"}},"tone":"muted"}}');
  });

  it("names on each of its four lists only the members that the List of core reads: id, item, stick, when and the prop layout", () => {
    const lists: Record<string, Record<string, unknown>> = {};
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (record.kind === "List") lists[record.id as string] = record;
        Object.values(record).forEach(walk);
      }
    };
    walk(ROOM_SPEC);
    expect(Object.keys(lists).sort()).toEqual(["conversation", "members", "questions", "waiting"]);
    for (const [id, list] of Object.entries(lists)) {
      expect(Object.keys(list).filter((key) => !["kind", "id", "item", "stick", "when", "props"].includes(key)), id).toEqual([]);
      expect(Object.keys((list.props as object | undefined) ?? {}).filter((key) => key !== "layout"), id).toEqual([]);
    }
    // Every List of an id is windowed in core; the conversation keeps its end while its view is at the end (follow mode).
    expect(lists.conversation.stick).toBe("end");
    expect(lists.members.props).toEqual({ layout: "grid" });
  });

  it("draws the transport status between the messages and the composer, only while the room cannot take a message or a member is not isolated (#F2119)", () => {
    const children = (ROOM_SPEC as unknown as { children: Record<string, unknown>[] }).children;
    expect(children.map((child) => child.kind)).toEqual(["Column", "Column", "Text", "Row"]);
    expect(children[2]).toEqual({ kind: "Text", props: { text: "/header/transport", size: "caption", tone: "muted" }, when: { eq: ["/header/transportShown", true] } });
    expect(JSON.stringify(children[0])).not.toContain('"/header/transport"');
  });

  it("is the tree of src/room/room-spec.ts", async () => {
    const { readFileSync } = await import("node:fs");
    expect(JSON.parse(readFileSync(new URL("../../ui/room.json", import.meta.url), "utf8"))).toEqual(ROOM_SPEC);
  });
});

describe("the kinds of the room tree", () => {
  it("are generic kinds of core only, which the room composes (C262)", () => {
    const kinds = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>;
        // A node is an object with a kind; a kind slot of a format value or a case name is no node.
        if (typeof record.kind === "string" && !record.kind.startsWith("item:") && !record.kind.startsWith("/")) kinds.add(record.kind);
        Object.values(record).forEach(walk);
      }
    };
    walk(ROOM_SPEC);
    const generic = ["Avatar", "Button", "Card", "ChoiceGroup", "Column", "Divider", "Each", "ElapsedText", "List", "RichText", "Row", "Select", "Switch", "Text", "TextArea"];
    expect([...kinds].sort().filter((kind) => !generic.includes(kind))).toEqual([]);
  });
});
