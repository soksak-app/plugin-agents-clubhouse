// The context of a line and the start of a turn (C220, docs/spec/room.md#addressed-views, docs/spec/room.md#relay-rules): the line that
// the room types into a member carries every record line that the member has not been sent, and only the relay rules start a turn: an
// owner message, a mention, `@all` and the leader. A line that calls no member rides in its next line and types nothing by itself.
import { describe, expect, it } from "vitest";
import { relayMessage, TURN_RULE } from "./room-relay";
import { createRoomRecord, leaderRoute, settledRelay } from "./room-record";
import { mockCore, settle } from "./test-core";

const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
const nameOf = (speaker: string): string => TEAM.find((member) => member.id === speaker)?.name ?? speaker;
const IDLE = (session: string) => ({ session, program: { state: "idle" as const } });

function relay(core: ReturnType<typeof mockCore>, message: string) {
  const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, leaderRoute(() => "s-l", () => TEAM));
  core.bound.record = record;
  record.append("owner", message);
  const done = settledRelay(record, (accepted) => relayMessage(core.ports, TEAM, message, record, { stopped: () => false, accepted, leader: "lead" }));
  return { record, done };
}

const linesOf = (core: ReturnType<typeof mockCore>, session: string) => core.submitted.filter((entry) => entry.session === session).map((entry) => entry.text);

describe("the context of a line (C220)", () => {
  it("carries to a worker the reply of another worker that does not mention it", async () => {
    const core = mockCore(TEAM.map((member) => IDLE(member.session)), { manual: true });
    const room = relay(core, "@W1 build it.");
    await core.submits(2);
    core.reply("s-1", "built the parser");
    await core.submits(3);
    // The reply of W1 reaches the leader during its turn; the leader then calls W2.
    core.reply("s-l", "@W2 review the parser.");
    await core.submits(4);
    expect(linesOf(core, "s-2")).toEqual([
      `[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@owner] @W1 build it. | [@W1] built the parser | [@Lead] @W2 review the parser. | [@clubhouse] ${TURN_RULE}`,
    ]);
    // The reply of W2 starts the leader, whose reply ends the conversation.
    core.reply("s-2", "looks fine");
    await core.submits(5);
    core.reply("s-l", "done");
    await room.done;
  });
});

describe("the start of a turn (C220)", () => {
  // Review 5 §4: without the status settled, a rule that gave each member of the relay a turn for every line that it had not been sent
  // would start each worker at the reply of the other, and their replies would start each other again.
  it("starts no worker and types no line into a working worker for a reply that does not call it, and settles", async () => {
    const core = mockCore(TEAM.map((member) => IDLE(member.session)), { manual: true });
    const room = relay(core, "@all report your status.");
    await core.submits(3);
    // W1 ends while W2 still works; its reply calls the leader only.
    core.reply("s-1", "w1 ready");
    await settle();
    expect(linesOf(core, "s-2")).toHaveLength(1);
    core.reply("s-2", "w2 ready");
    await settle();
    expect(linesOf(core, "s-1")).toHaveLength(1);
    // The leader answers without a mention: no worker starts, and the conversation settles.
    core.reply("s-l", "noted");
    await room.done;
    expect(linesOf(core, "s-1")).toHaveLength(1);
    expect(linesOf(core, "s-2")).toHaveLength(1);
    expect(room.record.lines.at(-1)?.text).toBe("the conversation settled");
    // Each worker has the reply of the other unsent, for its next line.
    expect((await room.record.unsent("s-1", "w1")).map((index) => room.record.lines.find((line) => line.record === index)?.text)).toEqual(["w2 ready", "noted", "the conversation settled"]);
  });
});
