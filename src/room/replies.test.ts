// The replies of the members (C217, docs/spec/room.md#replies): the room reads the reply of each turn from the items of the member session
// through the agents plugin, keyed by the line that it typed, and the conversation ends when no member has a waiting line.
import { describe, expect, it } from "vitest";
import { relayMessage } from "./room-relay";
import { createRoomRecord, settledRelay } from "./room-record";
import { mockCore, settle } from "./test-core";

const nameOf = (speaker: string): string => (speaker === "owner" ? "owner" : speaker === "lead" ? "Lead" : speaker === "worker" ? "Worker" : speaker);

function relay(core: ReturnType<typeof mockCore>, members: { id: string; name: string; session: string }[], message: string, leader: string) {
  const record = createRoomRecord([], {}, nameOf, () => {});
  core.bound.record = record;
  const follow = new Set<() => void>();
  record.append("owner", message);
  const done = settledRelay(record, (accepted) =>
    relayMessage(core.ports, members, message, record, {
      stopped: () => false,
      accepted,
      leader,
      followUps: (listener) => (follow.add(listener), () => void follow.delete(listener)),
    }),
  );
  // An owner line during the relay, as message.send adds it (docs/spec/room.md#owner-follow-up).
  const followUp = (text: string) => {
    record.append("owner", text);
    for (const listener of [...follow]) listener();
  };
  return { record, done, followUp };
}

describe("a reply read from the session (C217)", () => {
  it("records one reply BETA GAMMA when GAMMA arrives while the member works and the turn item comes one event after idle", async () => {
    const core = mockCore([{ session: "s-1", program: { state: "idle" } }], { manual: true });
    const room = relay(core, [{ id: "lead", name: "Lead", session: "s-1" }], "Say BETA.", "lead");
    await core.submits(1);
    room.followUp("Also put the word GAMMA in that same reply.");
    await core.submits(2);
    // The member writes its reply, reports idle, and the turn item follows in the next change of its row.
    core.add("s-1", { kind: "text", text: "BETA GAMMA" });
    core.setState("s-1", "idle");
    await settle();
    expect(room.record.lines.filter((line) => line.speaker === "lead")).toEqual([]);
    core.add("s-1", { kind: "turn" });
    await room.done;
    expect(room.record.lines.map((line) => [line.speaker, line.text])).toEqual([
      ["owner", "Say BETA."],
      ["owner", "Also put the word GAMMA in that same reply."],
      ["lead", "BETA GAMMA"],
      ["clubhouse", "the conversation settled"],
    ]);
  });

  it("records the reply once when the agents plugin takes back an interrupt it gave before the records, and records no line for that interrupt", async () => {
    const core = mockCore([{ session: "s-1", program: { state: "idle" } }, { session: "s-2", program: { state: "idle" } }], { manual: true });
    const members = [{ id: "worker", name: "Worker", session: "s-1" }, { id: "lead", name: "Lead", session: "s-2" }];
    const room = relay(core, members, "@Worker check it.", "lead");
    await core.submits(2);
    const typed = core.items("s-1")[0];
    // The program reports idle before its records: the tracker gives the turn an interrupt and a turn item.
    core.setState("s-1", "idle");
    core.add("s-1", { kind: "system", subtype: "interrupt", text: null, data: { reason: "interrupted", message: null } }, { kind: "turn" });
    await settle();
    expect(core.harvester.noReply("s-1")).toBe("system interrupt interrupted");
    // The records arrive and take the interrupt back with a new generation.
    core.regenerate("s-1", [typed, { kind: "text", text: "checked" }, { kind: "turn" }]);
    await settle();
    // The reply of the worker reaches the leader during its turn, and its reply ends the conversation.
    expect(core.submitted.filter((entry) => entry.session === "s-2").at(-1)?.text).toContain("[@Worker] checked");
    core.reply("s-2", "noted");
    await room.done;
    expect(room.record.lines.filter((line) => line.speaker === "worker").map((line) => line.text)).toEqual(["checked"]);
    // A further read of another generation records nothing again.
    core.regenerate("s-1", [typed, { kind: "text", text: "checked" }, { kind: "turn" }]);
    await settle();
    expect(room.record.lines.filter((line) => line.speaker === "worker").map((line) => line.text)).toEqual(["checked"]);
  });
});
