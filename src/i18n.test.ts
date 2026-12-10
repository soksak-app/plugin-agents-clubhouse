// The input placeholder names the mentions of the room (docs/spec/room.md#mentions), `@all` among them (C95-1), in the words of the room
// design, short enough for the two lines of the composer (C226).
import { describe, expect, it } from "vitest";
import { t, tp } from "./i18n";

describe("the input placeholder", () => {
  it("names the @ mention and @all in each language", () => {
    expect(t("placeholder", "en")).toBe("Message… (Enter to send, @name to mention, @all for everyone)");
    expect(t("placeholder", "ko")).toBe("메시지… (Enter 전송, @이름 지목, @all 모두)");
  });
});

// C198 (docs/spec/room.md#conversation-view): the small mark under a line names the members that received it.
describe("the received mark", () => {
  it("names the members that received a line in each language", () => {
    expect(tp("receivedBy", "en", { members: "Claude, Codex" })).toBe("received by Claude, Codex");
    expect(tp("receivedBy", "ko", { members: "Claude, Codex" })).toBe("Claude, Codex 받음");
  });
});
