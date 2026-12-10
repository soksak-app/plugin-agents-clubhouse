// The state of a room tab (docs/spec/room.md#restart): the assigned group, the conversation, the sessions that the
// room opened, the sessions that received the room protocol and the delivered numbers of the room record, written through the tab state of the view and read back at start.
import { describe, expect, it } from "vitest";
import manifest from "../../plugin.json";
import { parseRoomState, serializedRoomState, type RoomState } from "./room-state";

const state: RoomState = {
  group: "group-1",
  conversation: [
    { speaker: "owner", text: "한 문장씩만", at: 1700000000000, elapsedMs: null, index: null },
    { speaker: "harness-harness", text: "여러분들, 저는 harness고\n커밋하는 일을 잘해요.", at: 1700000001000, elapsedMs: 900, index: "harness가 커밋을 잘한다고 소개했다." },
  ],
  sessions: ["owned-1"],
  protocolSessions: ["owned-1"],
  addressed: { "owned-1": [0, 1] },
  delivered: { "owned-1": 2 },
  sent: { "owned-1": 2 },
  worktrees: { "harness-harness": { root: "/work/game", worktree: "/home/p/soksak/worktrees/game-1a2b3c4d/tab-1/harness-harness", branch: "clubhouse/tab-1/harness-harness", integration: "main" } },
  conversations: { "harness-harness": { home: "/home/p/accounts/a", folder: "/home/p/soksak/worktrees/game-1a2b3c4d/tab-1/harness-harness", id: "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f" } },
  harvest: { "owned-1": { generation: 0, from: 12, lines: [{ hash: "0123456789abcdef", count: 2, state: "sent" }] } },
  keys: { "owned-1": "k-1" },
  arrangement: "tabs",
};

describe("parseRoomState", () => {
  it("reads the reading state of each session, and a state written before it as {} (docs/spec/room.md#restart)", () => {
    const { harvest: _harvest, keys: _keys, ...earlier } = state;
    expect(parseRoomState(earlier)?.harvest).toEqual({});
    expect(parseRoomState(earlier)?.keys).toEqual({});
    expect(() => parseRoomState({ ...state, keys: { "owned-1": "" } })).toThrow("room tab state: keys must be an object of session to member key");
    expect(() => parseRoomState({ ...state, harvest: { "owned-1": { generation: 0, from: -1, lines: [] } } })).toThrow(
      "room tab state: harvest owned-1 must be {generation, from, lines: [{hash, count, state}]}",
    );
  });

  it("reads the group and the addressed lists (docs/spec/room.md#group)", () => {
    expect(parseRoomState(JSON.parse(serializedRoomState(state)))).toEqual(state);
  });

  it("refuses the roster of the earlier form, a group that is no identifier and an addressed list out of order (docs/spec/room.md#group)", () => {
    const { group: _group, ...rest } = state;
    expect(() => parseRoomState({ ...rest, roster: [] })).toThrow("room tab state: unknown field roster");
    expect(() => parseRoomState(rest)).toThrow("room tab state: group must be a group identifier or null, got undefined");
    expect(() => parseRoomState({ ...state, group: "" })).toThrow('room tab state: group must be a group identifier or null, got ""');
    expect(parseRoomState({ ...state, group: null })?.group).toBeNull();
    expect(() => parseRoomState({ ...state, addressed: { "owned-1": [1, 0] } })).toThrow("room tab state: addressed owned-1 must hold increasing record indexes below 2");
  });

  it("refuses a sent position beyond the addressed list of its session", () => {
    expect(() => parseRoomState({ ...state, addressed: { "owned-1": [1] } })).toThrow("room tab state: delivered owned-1 must be an integer from 0 to 1, got 2");
  });

  // C217 (docs/spec/room.md#restart): the answer command that took the open tokens is gone, so a state of 0.0.36 or earlier reads without
  // them, and a state without them reads too.
  it("drops the open tokens of a state of 0.0.36 or earlier, and refuses tokens that are no array", () => {
    const earlier = { ...state, turns: [{ turn: "t-1", session: "owned-1", member: "harness-harness", count: 2 }] };
    expect(parseRoomState(earlier)).toEqual(state);
    expect(() => parseRoomState({ ...state, turns: {} })).toThrow("room tab state: turns must be an array, got {}");
  });

  it("refuses to write a state over the 1048576 bytes of surface.unload, with its size", () => {
    const big = { ...state, conversation: [{ speaker: "owner", text: "x".repeat(1048576), at: null, elapsedMs: null, index: null }] };
    expect(() => serializedRoomState(big)).toThrow(/^the state is \d+ bytes, over the limit of 1048576 bytes$/);
    expect(JSON.parse(serializedRoomState(state))).toEqual(state);
  });

  it("refuses a state without the delivered numbers of the room record", () => {
    const { delivered: _current, ...rest } = state;
    expect(() => parseRoomState(rest)).toThrow("room tab state: delivered must be an object of session counts, got undefined");
  });

  // C192 (docs/spec/room.md#restart): the room has no mode; a tab state of 0.0.36 or earlier holds one, and the room still reads it.
  it("reads a state without a mode, and ignores the mode turn or simul of a state written by 0.0.36 or earlier", () => {
    expect(parseRoomState(state)).toEqual(state);
    for (const mode of ["turn", "simul"]) {
      const read = parseRoomState({ ...state, mode });
      expect(read).toEqual(state);
      // The next write omits the mode.
      expect(JSON.parse(serializedRoomState(read!))).not.toHaveProperty("mode");
    }
  });

  it("refuses a stored mode other than turn and simul", () => {
    expect(() => parseRoomState({ ...state, mode: "all" })).toThrow('room tab state: mode must be turn or simul, got "all"');
    expect(() => parseRoomState({ ...state, mode: null })).toThrow("room tab state: mode must be turn or simul, got null");
  });

  it("reads the selected arrangement and defaults earlier states to tabs", () => {
    const { arrangement: _arrangement, ...earlier } = state;
    expect(parseRoomState(earlier)?.arrangement).toBe("tabs");
    for (const arrangement of ["tabs", "spread", "layers"] as const) {
      expect(parseRoomState({ ...state, arrangement })?.arrangement).toBe(arrangement);
    }
    expect(() => parseRoomState({ ...state, arrangement: "tiles" })).toThrow('room tab state: arrangement must be tabs, spread or layers, got "tiles"');
    expect(JSON.parse(serializedRoomState(state))).toHaveProperty("arrangement", "tabs");
  });

  it("reads null as a room without a stored state", () => {
    expect(parseRoomState(null)).toBeNull();
  });

  // C148 (docs/spec/room.md#worktrees): the worktree of each member with one.
  it("refuses a worktree that is not {root, worktree, branch, integration} with absolute paths", () => {
    const { worktrees: _w, ...without } = state;
    expect(() => parseRoomState(without)).toThrow("room tab state: worktrees must be an object of member identifier to worktree, got undefined");
    expect(() => parseRoomState({ ...state, worktrees: { a: { root: "work", worktree: "/w", branch: "b", integration: "main" } } })).toThrow(
      'room tab state: worktree a must be {root, worktree, branch, integration} with absolute paths, got {"root":"work","worktree":"/w","branch":"b","integration":"main"}',
    );
  });

  // C131 (docs/spec/room.md#conversation-resume): the conversation of each member whose session opened.
  it("refuses a conversation that is not {home, folder, id} with absolute paths and a UUID or null", () => {
    const { conversations: _c, ...without } = state;
    expect(() => parseRoomState(without)).toThrow("room tab state: conversations must be an object of member identifier to conversation, got undefined");
    expect(parseRoomState({ ...state, conversations: { a: { home: "/h", folder: "/w", id: null } } })?.conversations).toEqual({ a: { home: "/h", folder: "/w", id: null } });
    expect(() => parseRoomState({ ...state, conversations: { a: { home: null, folder: "/w", id: null } } })).toThrow(
      'room tab state: conversation a must be {home, folder, id} with an absolute home, an absolute folder and a UUID or null, got {"home":null,"folder":"/w","id":null}',
    );
    expect(() => parseRoomState({ ...state, conversations: { a: { home: "h", folder: "/w", id: null } } })).toThrow(
      'room tab state: conversation a must be {home, folder, id} with an absolute home, an absolute folder and a UUID or null, got {"home":"h","folder":"/w","id":null}',
    );
    expect(() => parseRoomState({ ...state, conversations: { a: { home: "/h", folder: "/w", id: "x" } } })).toThrow(
      'room tab state: conversation a must be {home, folder, id} with an absolute home, an absolute folder and a UUID or null, got {"home":"/h","folder":"/w","id":"x"}',
    );
  });

  // C230: the member section moved to the card sidebar and has no fold; a state written before keeps folded, which the reader ignores.
  it("reads a state written with the fold of the member section of 0.0.36 and ignores the fold", () => {
    expect(parseRoomState({ ...state, folded: true })).toEqual(state);
    expect(JSON.parse(serializedRoomState(state))).not.toHaveProperty("folded");
  });

  it("reads back the state that the room wrote, with an answer of several lines", () => {
    expect(parseRoomState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it("refuses a value of another form with the field and the value it found", () => {
    expect(() => parseRoomState({ ...state, folded: "no" })).toThrow('room tab state: folded must be true or false, got "no"');
    expect(() => parseRoomState({ ...state, conversation: "x" })).toThrow("room tab state: conversation must be an array of {speaker, text, at, elapsedMs, index}");
    expect(() => parseRoomState({ ...state, protocolSessions: [3] })).toThrow(
      "room tab state: protocolSessions must be an array of session identifiers",
    );
    expect(() => parseRoomState({ ...state, delivered: { "owned-1": 3 } })).toThrow(
      "room tab state: delivered owned-1 must be an integer from 0 to 2, got 3",
    );
    expect(() => parseRoomState({ ...state, delivered: [] })).toThrow("room tab state: delivered must be an object of session counts, got []");
    expect(() => parseRoomState([])).toThrow("room tab state must be an object, got []");
  });

  it("refuses the earlier field taught, whose sessions received a protocol line without the answer command", () => {
    const { protocolSessions: _current, ...rest } = state;
    expect(() => parseRoomState({ ...rest, taught: ["owned-1"] })).toThrow("room tab state: unknown field taught");
  });

  it("refuses a conversation entry without its times, and accepts null times (docs/spec/room.md#timing)", () => {
    expect(() => parseRoomState({ ...state, conversation: [{ speaker: "owner", text: "hi" }] })).toThrow(
      "room tab state: conversation must be an array of {speaker, text, at, elapsedMs, index}",
    );
    const timed = [{ speaker: "owner", text: "hi", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "yes", at: 1700000000000, elapsedMs: 12400, index: "a agreed." }];
    expect(parseRoomState({ ...state, conversation: timed })?.conversation).toEqual(timed);
  });

  it("refuses the team of the earlier form, because the room has no team (docs/spec/room.md#leader)", () => {
    expect(() => parseRoomState({ ...state, team: [] })).toThrow("room tab state: unknown field team");
  });

  it("refuses a conversation entry without its index or with an index that is not one non-empty line (docs/spec/room.md#index-sentence)", () => {
    const entry = { speaker: "a", text: "yes", at: 1700000000000, elapsedMs: 12400 };
    for (const conversation of [[entry], [{ ...entry, index: "" }], [{ ...entry, index: "one\ntwo" }], [{ ...entry, index: 3 }]]) {
      expect(() => parseRoomState({ ...state, conversation })).toThrow("room tab state: conversation must be an array of {speaker, text, at, elapsedMs, index}");
    }
  });

  it("is declared as the tab state format 4, the form with the conversation of each member (docs/spec/room.md#restart)", () => {
    expect(manifest.surface.unload).toEqual({ format: 4, maxBytes: 1048576 });
  });
});

describe("the record form of C252 (docs/spec/room.md#restart)", () => {
  const { conversation: _conversation, addressed: _addressed, ...rest } = state;
  const recorded = {
    ...rest,
    record: { name: "room.jsonl", length: 2, size: 240, checkpoints: [{ index: 0, offset: 0 }], counts: { size: 2, by: { owner: 1, reviewer: 1 } }, sentCounts: { "owned-1": { size: 2, by: { owner: 1, reviewer: 1 } } } },
    delivered: { "owned-1": 2 },
    sent: { "owned-1": 2 },
  };

  it("reads record in place of conversation and addressed, with sent and delivered as record indexes", () => {
    expect(parseRoomState(recorded)).toMatchObject({ record: recorded.record, delivered: { "owned-1": 2 }, sent: { "owned-1": 2 } });
  });

  it("refuses record together with the earlier form and a position past the record", () => {
    expect(() => parseRoomState({ ...recorded, conversation: state.conversation })).toThrow("room tab state: ");
    expect(() => parseRoomState({ ...recorded, sent: { "owned-1": 3 } })).toThrow("room tab state: sent owned-1 must be an integer from 2 to 2, got 3");
  });

  // Decision of 2026-12-09: the record keeps the counts of the entries and of the part before each sent index, so the open reads no part
  // of the file in proportion to its size.
  it("refuses counts of another form and a session of sent without its counts", () => {
    expect(() => parseRoomState({ ...recorded, record: { ...recorded.record, counts: { size: 2 } } })).toThrow("room tab state: record must be");
    expect(() => parseRoomState({ ...recorded, record: { ...recorded.record, sentCounts: {} } })).toThrow("room tab state: record sentCounts must name the sessions of sent, owned-1, got none");
  });

  it("still reads the earlier form, which the room moves into the record file at start", () => {
    expect(parseRoomState(state)?.conversation).toEqual(state.conversation);
  });
});
