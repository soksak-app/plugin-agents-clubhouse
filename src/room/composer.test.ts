// @vitest-environment jsdom
// The message input of the composer (C226, docs/spec/room.md#mood): two lines high, so its placeholder shows whole; the first form was
// one line of 20 points under a placeholder of three lines, which the field cut after `@로 모델 지목`.
import { describe, expect, it } from "vitest";
import { COMPOSER_ROWS, createMessageInput } from "./composer";

describe("the message input", () => {
  it("is two lines high with no smaller minimum and shows the placeholder", () => {
    const input = createMessageInput(document, "메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(COMPOSER_ROWS).toBe(2);
    expect(input.rows).toBe(2);
    expect(input.placeholder).toBe("메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(input.style.minHeight).toBe("");
  });
});
