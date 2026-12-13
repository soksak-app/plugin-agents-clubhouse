// The service side of the room as a spec surface (src/room/room-ui.ts) and its tree (src/room/room-spec.ts): every slot of the tree
// reads a member that the state or the rows of its list hold, ui.state carries the whole windows, and ui.patch carries only what changed.
import { describe, expect, it } from "vitest";
import { COMPOSITIONS, MEMBERS_SPEC, ROOM_SPEC } from "./room-spec";
import { LIST_NAMES, roomUiLists, uiOps, uiPatch, uiState, type RoomUiView } from "./room-ui";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";
import type { StatusEntry } from "./conversation-status";

const entry = (speaker: string, text: string, sections: StatusEntry["sections"] = []): StatusEntry => ({ record: 0, speaker, text, at: null, elapsedMs: null, index: null, sections, receivedBy: [] });
// The entries of a conversation with their record indexes (C252).
const indexed = (entries: StatusEntry[]): StatusEntry[] => entries.map((one, record) => ({ ...one, record }));
const names = (id: string): string => ({ a: "Alpha" })[id] ?? id;

function view(entries: StatusEntry[], unseen = 0): RoomUiView {
  const value = { entries: indexed(entries), total: entries.length, waiting: [{ member: "a", session: "s", step: "turn" as const, program: "working" as const }], delivery: [], questions: [{ member: "a", session: "s", rows: ["?"], choices: ["yes"] }] };
  return {
    state: {
      header: { title: "room", summary: [{ id: "working", text: "1 working", tone: "acc" }], resumable: true, resumeLabel: "Resume", transport: "ready", transportShown: false, group: "g", groups: [{ value: "g", label: "G" }], stopLabel: "stop", stopDisabled: true },
      composer: { hint: "say", disabled: false, busy: false, stopEnabled: false, sendLabel: "send", stopLabel: "stop" },
      lines: { empty: entries.length === 0, emptyText: "none yet" },
      follow: { unseen, label: `${unseen} new` },
      mention: { open: false },
      lang: "en",
    },
    lists: roomUiLists({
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
      // The key of an Each reads the element of its own row, so it is found with the item of the Each below, not with the props here (C278).
      if (name === "props" && record.kind === "Each") {
        const { key: _key, ...rest } = member as Record<string, unknown>;
        slots(rest, list, found);
        continue;
      }
      const items = record.kind === "Each" ? (record.props as Record<string, string>).items : null;
      const each = items === null ? null : items.startsWith("item:/") ? items.slice(5) : items;
      const inner = name === "item" && record.kind === "List" ? (record.id as string)
        // An Each over an array of the state reads its elements.
        : name === "item" && each !== null && !items!.startsWith("item:/") ? `state:${each}`
        : name === "item" && each !== null ? `${list}:${each}`
        : name === "item" && record.list !== undefined ? (record.list as string) : list;
      if (name === "item" && record.kind === "Each") {
        const key = (record.props as Record<string, unknown>).key;
        if (typeof key === "string" && key.startsWith("item:/")) found.push({ list: inner, pointer: key.slice(5) });
      }
      slots(member, inner, found);
    }
  }
  return found;
}

describe("the room tree", () => {
  it("reads only members that the state or the rows of its list hold", () => {
    // The owner line was received by a member, so a row holds the read Chips (C204).
    const shown = view([{ ...entry("owner", "go"), receivedBy: ["a"] }, entry("a", "(claim) src/x.ts"), entry("a", "done", [{ to: "owner", text: "yes" }]), entry("clubhouse", "settled")]);
    const found = slots(ROOM_SPEC, null);
    expect(found.length).toBeGreaterThan(20);
    for (const { list, pointer } of found) {
      if (list === null) {
        expect(read(shown.state, pointer), pointer).not.toBeUndefined();
        continue;
      }
      if (list.startsWith("state:")) {
        const elements = read(shown.state, list.slice(6)) as unknown[];
        expect(elements.some((value) => read(value, pointer) !== undefined), `${list} ${pointer}`).toBe(true);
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

  it("names on each of its three lists only the members that the List of core reads: id, item, stick, when and the prop layout", () => {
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
    // The members are a section of the room card (C230), so the room tree holds no member list.
    expect(Object.keys(lists).sort()).toEqual(["conversation", "questions", "waiting"]);
    for (const [id, list] of Object.entries(lists)) {
      expect(Object.keys(list).filter((key) => !["kind", "id", "item", "stick", "when", "props"].includes(key)), id).toEqual([]);
      expect(Object.keys((list.props as object | undefined) ?? {}).filter((key) => key !== "layout"), id).toEqual([]);
    }
    // Every List of an id is windowed in core; the conversation keeps its end while its view is at the end (follow mode).
    expect(lists.conversation.stick).toBe("end");
  });

  it("draws the transport status between the messages and the composer, only while the room cannot take a message or a member is not isolated (#F2119)", () => {
    // The status line stands first in the foot band, over the composer (C273).
    const children = ((ROOM_SPEC as unknown as { children: Record<string, unknown>[] }).children[2] as { children: Record<string, unknown>[] }).children;
    expect(children.map((child) => child.kind)).toEqual(["Text", "Row"]);
    expect(children[0]).toEqual({ kind: "Text", props: { text: "/header/transport", size: "caption", tone: "muted" }, when: { eq: ["/header/transportShown", true] } });
    expect(JSON.stringify((ROOM_SPEC as unknown as { children: Record<string, unknown>[] }).children[0])).not.toContain('"/header/transport"');
  });

  // C227 (docs/spec/room.md#conversation-view): the room design v19 draws the bubbles one after another, so the tree that core draws
  // holds no Divider and no row of the conversation is a divider, whatever the turns of the members.
  it("draws no divider between the turns of the members, in the tree and in the rows (C227)", () => {
    expect(JSON.stringify(ROOM_SPEC)).not.toContain('"kind":"Divider"');
    const shown = view([entry("owner", "go"), entry("a", "1"), entry("a", "(claim) src/x.ts"), entry("a", "2"), entry("owner", "next"), entry("a", "3")]);
    expect(shown.lists.conversation.map((row) => (row.value as { kind: string }).kind)).toEqual(["bubble", "bubble", "bubble", "bubble", "bubble"]);
    expect(JSON.stringify(shown.lists.conversation)).not.toMatch(/round/u);
  });

  // C226 (docs/spec/room.md#mood): the message input starts two lines high, as the composer of the room design v19 (`rows="2"`).
  it("draws the message input at least two lines high with the placeholder of the design (C226)", () => {
    const composer = COMPOSITIONS.composer as unknown as { children: { kind: string; props?: Record<string, unknown> }[] };
    const input = composer.children.find((child) => child.kind === "TextArea")!;
    expect(input.props).toMatchObject({ hint: "/composer/hint", rows: 2 });
    expect(Number(input.props!.maxRows)).toBeGreaterThan(2);
  });

  // The generic TextArea draws its own placeholder as a single line even though its entered text wraps. Core must provide a wrapping
  // placeholder treatment in the generic renderer, not in this plugin's spec tree, so the same field works at every room width (C232).
  it("uses the localized design placeholder in the input field without requiring plugin-specific UI", () => {
    const composer = COMPOSITIONS.composer as unknown as { children: { kind: string; expose?: string; props?: Record<string, unknown> }[] };
    const input = composer.children.find((child) => child.kind === "TextArea")!;
    expect(input.kind).toBe("TextArea");
    expect(input.props).toMatchObject({ hint: "/composer/hint", rows: 2, maxRows: 8 });
    expect(input.expose).toBe("soksak-plugin-agents-clubhouse.input");
  });

  // C273 (room design v19, Main.dc.html `.composer .set-btn`): the send button follows the input. While the room cannot take a message,
  // as before a group is assigned, the input is disabled and the send button too, so it does not look pressable (gap C6).
  it("disables the send button with the input while the room cannot take a message (C273)", () => {
    const composer = COMPOSITIONS.composer as unknown as { children: { kind: string; expose?: string; props?: Record<string, unknown> }[] };
    const send = composer.children.find((child) => child.expose === "soksak-plugin-agents-clubhouse.send")!;
    const input = composer.children.find((child) => child.kind === "TextArea")!;
    expect(send.props).toMatchObject({ disabled: "/composer/disabled" });
    expect(send.props!.disabled).toBe(input.props!.disabled);
  });

  // C273 (room design v19, Main.dc.html `.rv-head`): the stop button `대화 멈추기` stands at the end of the head, after the summary
  // Badges, and the composer holds only the input and the send button (`.composer`). It is drawn disabled while the stop is not
  // enabled (docs/spec/room.md#commands, conversation.stop), not left out.
  it("draws the stop button at the end of the head, disabled while the stop is not enabled, and none in the composer (C273)", () => {
    const head = COMPOSITIONS.head as unknown as { children: { kind: string; expose?: string; when?: unknown; props?: Record<string, unknown> }[] };
    const stop = head.children.at(-1)!;
    expect(stop.expose).toBe("soksak-plugin-agents-clubhouse.stop");
    expect(stop.props).toMatchObject({ label: "/header/stopLabel", disabled: "/header/stopDisabled" });
    expect(stop.when).toBeUndefined();
    const composer = COMPOSITIONS.composer as unknown as { children: { kind: string }[] };
    expect(composer.children.map((child) => child.kind)).toEqual(["TextArea", "Button"]);
  });

  // C273: the messages column starts with the empty text of the lines, a centered muted caption shown only while /lines/empty holds.
  it("draws the empty text of the lines first in the messages column, only while the conversation is empty (C273)", () => {
    const messages = (ROOM_SPEC as unknown as { children: { props?: Record<string, unknown>; children?: unknown[] }[] }).children[1];
    expect(messages.children![0]).toEqual({ kind: "Column", props: { align: "center" }, when: { eq: ["/lines/empty", true] },
      children: [{ kind: "Text", props: { text: "/lines/emptyText", tone: "muted", size: "caption" } }] });
  });

  // C273 (gap M2): the empty text of the member section is a caption as its title `멤버` is, so the title does not read smaller than the
  // line under it (r12: title 19 px, `멤버 없음` 20 px of ink at the small size).
  it("draws the empty text of the member section as a muted caption, as its title (C273)", () => {
    const section = MEMBERS_SPEC as unknown as { children: { props?: Record<string, unknown> }[] };
    expect(section.children[0].props).toMatchObject({ text: "/head", size: "caption", tone: "muted" });
    expect(section.children[1].props).toEqual({ text: "/emptyText", tone: "muted", size: "caption" });
  });

  // C273 (room design v19, Main.dc.html, gaps H1, H2, S1, C1): the view is three bands of core (F2177): the head band (.rv-head, padding
  // 8/12, rule below), the lines band (.rv-lines, padding 12/14 on bg1) and the foot band (.composer, padding 8/10, rule above), which
  // holds the status line over the composer, so no part of the view touches the edge of its card.
  it("draws the head, the lines and the foot as bands of core (C273, F2177)", () => {
    const view = ROOM_SPEC as unknown as { children: { kind: string; props?: Record<string, unknown>; children?: { kind: string; when?: unknown; props?: Record<string, unknown> }[] }[] };
    expect(view.children.map((child) => [child.kind, child.props?.band])).toEqual([["Row", "head"], ["Column", "lines"], ["Column", "foot"]]);
    const foot = view.children[2];
    expect(foot.children!.map((child) => child.kind)).toEqual(["Text", "Row"]);
    expect(foot.children![0].when).toEqual({ eq: ["/header/transportShown", true] });
    expect(COMPOSITIONS.composer).toBe(foot.children![1]);
    // The member section takes no band: the card sidebar of core pads it, as the design pads `.members` 8 on bg (gap M3).
    expect((MEMBERS_SPEC as unknown as { props: Record<string, unknown> }).props.band).toBeUndefined();
  });

  it("keeps the composer mood-free while both controls send messages (C228)", () => {
    const composer = COMPOSITIONS.composer as unknown as { children: { kind: string; [key: string]: unknown }[] };
    expect(JSON.stringify(composer)).not.toContain("mood");
    const sends = composer.children.filter((child) => JSON.stringify(child).includes("soksak-plugin-agents-clubhouse.message.send"));
    expect(sends).toHaveLength(2);
  });

  it("wraps the head and shrinks the group selector without cutting the summary or stop control (C231)", () => {
    const head = COMPOSITIONS.head as unknown as {
      kind: string;
      props?: Record<string, unknown>;
      children: { kind: string; props?: Record<string, unknown>; item?: { kind: string } }[];
    };
    expect(head.kind).toBe("Row");
    expect(head.props).toMatchObject({ wrap: true });
    expect(head.children.map((child) => child.kind)).toEqual(["Select", "Button", "Each", "Button"]);
    expect(head.children[0].props).toMatchObject({ shrink: true });
    expect(head.children[2].item?.kind).toBe("Badge");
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
    const generic = ["Avatar", "Badge", "Button", "Chip", "Card", "ChoiceGroup", "Column", "Divider", "Dot", "Each", "ElapsedText", "List", "Progress", "RichText", "Row", "Select", "Switch", "Text", "TextArea"];
    expect([...kinds].sort().filter((kind) => !generic.includes(kind))).toEqual([]);
  });

  // The kinds of the pinned core are the constructors of @soksak/plugin-api/ui-kinds, which core generates from its component specs, and
  // List of the builder; a tree kind that the pin does not hold is a kind that the drawing core does not know (C263, C266).
  it("are kinds of the pinned @soksak/plugin-api, in the room tree and in the member section (C263, C266)", async () => {
    const pinned = new Set(Object.keys(await import("@soksak/plugin-api/ui-kinds")));
    const kindsOf = (value: unknown, kinds = new Set<string>()): Set<string> => {
      if (Array.isArray(value)) value.forEach((each) => kindsOf(each, kinds));
      else if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (typeof record.kind === "string" && !record.kind.startsWith("item:") && !record.kind.startsWith("/")) kinds.add(record.kind);
        Object.values(record).forEach((each) => kindsOf(each, kinds));
      }
      return kinds;
    };
    expect([...kindsOf([ROOM_SPEC, MEMBERS_SPEC])].sort().filter((kind) => !pinned.has(kind))).toEqual([]);
  });
});

describe("the room parts", () => {
  // The room parts of the core inventory (docs/spec/component-inventory.json, F1987-6.94) are compositions of generic kinds, each a
  // named node of this tree; the head, the mention, the bubble meta, the report bar, the status line and the member section and row too.
  const kindsOf = (value: unknown, kinds = new Set<string>()): Set<string> => {
    if (Array.isArray(value)) value.forEach((each) => kindsOf(each, kinds));
    else if (value !== null && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (typeof record.kind === "string" && !record.kind.startsWith("item:")) kinds.add(record.kind);
      Object.values(record).forEach((each) => kindsOf(each, kinds));
    }
    return kinds;
  };
  const within = (part: unknown): boolean => JSON.stringify(ROOM_SPEC).includes(JSON.stringify(part));

  it("names each composition of the inventory, and the tree draws each (F1987-6.94)", () => {
    expect(Object.keys(COMPOSITIONS).sort()).toEqual(["body", "bubble", "bubbleMeta", "composer", "head", "lines", "memberRow", "memberSection", "mention",
      "name", "note", "pendingLine", "question", "reportBar", "statusLine", "systemLine", "unseenPill", "view", "who"]);
    // The member section and its rows are drawn by the section of the room card from the status members (C230), not by the room tree.
    for (const [name, part] of Object.entries(COMPOSITIONS)) expect(within(part), name).toBe(name !== "memberSection" && name !== "memberRow");
    expect(COMPOSITIONS.view).toBe(ROOM_SPEC);
  });

  it("writes the names of its compositions to ui/compositions.json, which the core inventory pins (F1987-6.94)", async () => {
    const { readFileSync } = await import("node:fs");
    const written = JSON.parse(readFileSync(new URL("../../ui/compositions.json", import.meta.url), "utf8"));
    expect(written).toEqual({ compositions: Object.keys(COMPOSITIONS).sort() });
  });

  it("composes the head of the group name, the summary Badges, the resume and the stop, with no fold (C230, F1987-6.94, C273)", () => {
    const head = COMPOSITIONS.head as { kind: string; children: { kind: string }[] };
    expect(head.kind).toBe("Row");
    // The stop ends the head, as Main.dc.html `.rv-head` and the core inventory roomHead (`then resume and stop at the end`) (C273).
    expect(head.children.map((child) => child.kind)).toEqual(["Select", "Button", "Each", "Button"]);
    // 다시 시작 (C235), only while the last conversation ended with the stop of the owner.
    expect(head.children[1]).toEqual({ kind: "Button", expose: "soksak-plugin-agents-clubhouse.resume", props: { label: "/header/resumeLabel" },
      press: { command: "soksak-plugin-agents-clubhouse.conversation.resume", params: {} }, when: { eq: ["/header/resumable", true] } });
    expect(head.children[2]).toEqual({ kind: "Each", props: { items: "/header/summary", key: "item:/id" }, item: { kind: "Badge", props: { text: "item:/text", tone: "item:/tone" } } });
  });

  it("composes a member row of a state Dot, the name and a Badge of its state (F1987-6.94)", () => {
    // A row that no tab shows has no press (C205), so the row is a Switch of the shown and the other Card.
    expect([...kindsOf(COMPOSITIONS.memberRow)].sort()).toEqual(["Badge", "Card", "Dot", "Row", "Switch", "Text"]);
    expect(COMPOSITIONS.memberSection).toEqual({ kind: "List", id: "members", item: COMPOSITIONS.memberRow });
    // A press of a row shows the tab of the session of the member (C230).
    expect(COMPOSITIONS.memberRow).toMatchObject({ cases: { true: { press: { command: "soksak-plugin-agents-clubhouse.member.show", params: { member: "item:/id" } } } } });
  });

  it("composes the bubble meta of the line time, the earlier report time, the elapsed time, the waits-for-owner Badge and the received Chip, and the report bar of a Progress (F1987-6.94)", () => {
    expect([...kindsOf(COMPOSITIONS.bubbleMeta)].sort()).toEqual(["Badge", "Chip", "Each", "ElapsedText", "Row", "Text"]);
    // The Badge of the progress stands in the head of the report bubble (C204), so the bar is the Progress alone.
    expect([...kindsOf(COMPOSITIONS.reportBar)].sort()).toEqual(["Progress"]);
    expect(COMPOSITIONS.reportBar).toMatchObject({ kind: "Progress", props: { fraction: "item:/fraction" } });
    expect(COMPOSITIONS.statusLine).toEqual({ kind: "Text", props: { text: "/header/transport", size: "caption", tone: "muted" }, when: { eq: ["/header/transportShown", true] } });
  });

  // C204 (docs/spec/room.md#conversation-view): the head of a report bubble is the name, ` · 진행 보고` and the Badge `<done>/<total>`, and
  // its body ends with the bar, as the room design v19 draws `.bub .who` with the Badge and `.bub .body .bar`; the texts of the meta line
  // are joined with ` · `, `14:09 · 이전 보고 14:05`, and the turn time follows the line time the same way.
  it("puts the progress Badge of a report in its head, the bar at the end of its body, and joins the meta texts with a dot (C204)", () => {
    const who = JSON.stringify(COMPOSITIONS.who);
    expect(who).toContain('{"kind":"Badge","props":{"text":"item:/progress","tone":"acc"},"when":{"not":{"empty":"item:/progress"}}}');
    expect([...kindsOf(COMPOSITIONS.reportBar)]).toEqual(["Progress"]);
    const meta = JSON.stringify(COMPOSITIONS.bubbleMeta);
    expect(meta).toContain('"prefix":{"format":"· {label} ","values":{"label":"item:/previousLabel"}}');
    expect(meta).toContain('{"kind":"Text","props":{"text":{"format":"· {elapsed}","values":{"elapsed":"item:/elapsed"}},"size":"caption","tone":"muted"}');
  });

  // C204 (docs/spec/room.md#conversation-view): the sender stands outside the bubble and the addressees are mentions inside its body, so
  // the card holds one RichText, whose blocks start each section with the mention of its addressee, and no heading Text of an addressee;
  // the members that received the bubble are one Chip each in its meta line, `읽음 · design`, `develop`, as the board `Room — 탭으로` draws.
  it("draws the body of a bubble as one RichText with no addressee heading, and one Chip per member that received it (C204)", () => {
    const card = (COMPOSITIONS.bubble as unknown as { children: Record<string, unknown>[] }).children[1] as { kind: string; children: unknown[] };
    expect(card.kind).toBe("Card");
    expect(card.children).toEqual([COMPOSITIONS.body, COMPOSITIONS.reportBar]);
    // The mention of the core inventory (roomMention) is a mention run of that RichText, so its composition is the body.
    expect(COMPOSITIONS.mention).toBe(COMPOSITIONS.body);
    expect(JSON.stringify(ROOM_SPEC)).not.toContain('"item:/to"');
    expect(JSON.stringify(ROOM_SPEC)).not.toContain('"item:/sections"');
    const meta = JSON.stringify(COMPOSITIONS.bubbleMeta);
    expect(meta).toContain('{"kind":"Each","props":{"items":"item:/reads","key":"item:/id"},"item":{"kind":"Chip","props":{"text":"item:/text"}}}');
    expect(meta).not.toContain("item:/received");
    // A line of the room keeps the small quiet line `<names> 받음` under its text.
    expect(COMPOSITIONS.systemLine).toMatchObject({ children: [{ kind: "Text" }, { kind: "ElapsedText" }, { kind: "Text", props: { text: "item:/received", size: "caption", tone: "muted" } }] });
  });

  it("gives a member row its dot and Badge tone, and a report bubble its progress (F1987-6.94)", () => {
    const facts = { open: () => true, asking: new Set<string>(), progress: new Map<string, string>(), finished: new Set<string>(), shown: () => true };
    const [card] = memberCards([{ id: "a", name: "Alpha", leader: false }], { ...facts, waited: new Set(["a"]), problemOf: () => null }, "en");
    expect([card!.dot, card!.tone]).toEqual(["work", "acc"]);
    const [problem] = memberCards([{ id: "a", name: "Alpha", leader: false }], { ...facts, waited: new Set(), problemOf: () => "no login" }, "en");
    expect([problem!.dot, problem!.tone]).toEqual(["wait", "err"]);
    // The reports of a turn are one report bubble with its progress (C204, C243).
    const entries = indexed([entry("owner", "go"), entry("a", "(report 2/5) parsed, next build")]);
    const rows = conversationRows({ entries, total: 2, waiting: [], delivery: [], questions: [] }, ["a"], names, "en");
    expect(rows.find((row) => row.kind === "report")).toMatchObject({ progress: "2/5", fraction: 0.4 });
  });
});
