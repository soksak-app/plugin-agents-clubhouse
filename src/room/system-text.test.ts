// C233 (docs/spec/room.md#conversation-view): the lines that the room draws for itself are in the language of the page. The record keeps
// the English text, which the members read and summary.ts reads (C229); the view draws its translation. The first form drew the record
// text, so a Korean room showed `the conversation settled 01:19` and `lead 기다리는 중: answer, program working · 0.1초` (proof rd1).
import { describe, expect, it } from "vitest";
import { noteText, systemText, waitText } from "./system-text";

describe("systemText", () => {
  it("draws each line of the room in Korean and keeps the record text in English", () => {
    const lines: [string, string][] = [
      ["the conversation settled", "대화가 마무리되었습니다"],
      ["the conversation ended: the owner stopped it", "방장이 대화를 멈췄습니다"],
      ["the conversation waits for the owner to answer @Lead, @W1", "대화가 방장의 답을 기다립니다: @Lead, @W1"],
      ["the owner resumed the conversation: go on from where it stopped", "방장이 대화를 다시 시작했습니다"],
      ["the relay failed: core refused the paste", "전달하지 못했습니다: core refused the paste"],
      [
        "@lead starts a new session: its folder /w/a left the repository /w, and its worktree /w/.wt/lead stays",
        "@lead 새 세션을 시작합니다: 폴더 /w/a가 저장소 /w를 벗어났고, worktree /w/.wt/lead는 그대로 둡니다",
      ],
      ["@lead works in /w/a without a worktree", "@lead는 worktree 없이 /w/a에서 일합니다"],
      [
        "the memory index /m/index.md has 230 lines, over 200; move pages into topic folders",
        "메모리 색인 /m/index.md가 230줄로 200줄을 넘습니다. 페이지를 주제 폴더로 옮기세요",
      ],
    ];
    for (const [record, korean] of lines) {
      expect(systemText(record, "ko")).toBe(korean);
      expect(systemText(record, "en")).toBe(record);
    }
  });

  it("draws a line that it does not know as the record has it", () => {
    expect(systemText("a line of a later version", "ko")).toBe("a line of a later version");
  });
});

describe("waitText", () => {
  it("names the step and the program of a waiting member in Korean", () => {
    expect(waitText("lead", { step: "answer", program: "working" }, "ko")).toBe("lead 기다리는 중: 답 · 프로그램 작업 중");
    expect(waitText("lead", { step: "answer", program: "idle" }, "ko")).toBe("lead 기다리는 중: 답 없이 멈춤 · 프로그램 쉼");
    expect(waitText("lead", { step: "protocol", program: "blocked" }, "ko")).toBe("lead 기다리는 중: 방 규칙 확인 · 프로그램 질문 중");
    expect(waitText("lead", { step: "turn", program: "ended" }, "ko")).toBe("lead 기다리는 중: 차례 시작 · 프로그램 끝남");
    expect(waitText("lead", { step: "turn", program: null }, "ko")).toBe("lead 기다리는 중: 차례 시작 · 프로그램 상태 모름");
  });

  it("keeps the English line of a page that is not Korean", () => {
    expect(waitText("lead", { step: "answer", program: "working" }, "en")).toBe("waiting for lead: answer, program working");
    expect(waitText("lead", { step: "answer", program: "idle" }, "en")).toBe("waiting for lead: idle without answer, program idle");
  });
});

describe("noteText", () => {
  it("names the kind of a note in the language of the page", () => {
    expect(noteText({ kind: "claim", text: "src/a.ts" }, "ko")).toBe("맡음 · src/a.ts");
    expect(noteText({ kind: "release", text: "src/a.ts" }, "ko")).toBe("놓음 · src/a.ts");
    expect(noteText({ kind: "claim", text: "src/a.ts" }, "en")).toBe("claim · src/a.ts");
  });
});
