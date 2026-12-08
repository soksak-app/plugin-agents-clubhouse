// @vitest-environment jsdom
// The message input of the composer (C226, docs/spec/room.md#mood): two lines high, so its placeholder shows whole; the first form was
// one line of 20 points under a placeholder of three lines, which the field cut after `@로 모델 지목`.
import { describe, expect, it } from "vitest";
import { COMPOSER_ROWS, createMessageField, createMessageInput } from "./composer";

describe("the message input", () => {
  it("is two lines high with no smaller minimum and shows the placeholder", () => {
    const input = createMessageInput(document, "메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(COMPOSER_ROWS).toBe(2);
    expect(input.rows).toBe(2);
    expect(input.placeholder).toBe("메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(input.style.minHeight).toBe("");
  });
});

// C232 (docs/spec/room.md#mood): the placeholder shows whole at any width. The two lines of C226 held it only in a wide room; in the
// default arrangement of two cards the input cut it after `메시지… (Enter 전송,` (proof rd1, capture rd1-working.png). The input is the
// multi-line Text of the design (`Text · 여러 줄`), so it takes the lines that the hint needs: the hint is a text of the box metrics of
// the input that wraps at its width, in the same cell of a grid as the input, which stretches to the height of that cell.
describe("the message field", () => {
  it("holds the input and the hint of the placeholder text in one cell, the hint hidden from assistive technology", () => {
    const { field, input, hint } = createMessageField(document, "메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(field.className).toBe("ch-field");
    expect([...field.children]).toEqual([input, hint]);
    expect(input.tagName).toBe("TEXTAREA");
    expect(input.rows).toBe(COMPOSER_ROWS);
    expect(input.placeholder).toBe("메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(hint.className).toBe("set-input set-input--multi ch-hint");
    expect(hint.textContent).toBe("메시지… (Enter 전송, @이름 지목, @all 모두)");
    expect(hint.getAttribute("aria-hidden")).toBe("true");
  });
});
