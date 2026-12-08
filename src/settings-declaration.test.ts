// The settings that plugin.json declares and core draws (core docs/spec/settings.md#declarations): the setting acceptAll shows the
// warning line of the design under its control while its value is accept (docs/spec/room.md#accept-all).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Item = { key?: string; warnIf?: unknown; warn?: unknown };
const manifest = JSON.parse(readFileSync(join(process.cwd(), "plugin.json"), "utf8")) as { settings: { sections: { items: Item[] }[] }[] };
const items = manifest.settings.flatMap((page) => page.sections.flatMap((section) => section.items));

describe("plugin.json settings", () => {
  it("declares the warning line of acceptAll for the value accept", () => {
    const accept = items.find((item) => item.key === "acceptAll");
    expect(accept?.warnIf).toBe("accept");
    expect(accept?.warn).toBe("모든 member가 확인 없이 명령을 실행한다.");
  });
});

// The texts, the order and the controls of the design settings-36 11.html (C178): the plugin row, the group 설정 and its settings.
const page = JSON.parse(readFileSync(join(process.cwd(), "plugin.json"), "utf8")) as {
  description: string;
  settings: { sections: { label: string; description?: string; items: Record<string, unknown>[] }[] }[];
};

describe("plugin.json settings of the design", () => {
  it("has the description of the design", () => {
    expect(page.description).toBe("여러 coding agent가 한 대화에 참여하는 방. 고른 member가 owned terminal session으로 시작하고, @이름으로 부른 member와 leader에게 메시지를 전한다.");
  });

  it("declares the group 설정 with the settings of the design in its order", () => {
    expect(page.settings).toHaveLength(1);
    expect(page.settings[0].sections).toHaveLength(1);
    const section = page.settings[0].sections[0];
    expect(section.label).toBe("설정");
    expect(section.description).toBe("플러그인이 선언한 설정.");
    expect(section.items).toEqual([
      {
        component: "Segmented", label: "모두 수락", key: "acceptAll", default: "ask",
        description: "accept면 각 member가 요청을 묻지 않고 수락하는 flag로 시작한다 (Claude Code --dangerously-skip-permissions, Codex --yolo).",
        warnIf: "accept", warn: "모든 member가 확인 없이 명령을 실행한다.",
        values: [{ value: "ask", label: "묻기" }, { value: "accept", label: "모두 수락" }],
      },
      // C228: the mood of the owner is a setting of the room, as the room design v19 keeps such choices in the room settings only.
      {
        component: "Select", label: "기분", key: "mood", default: "none",
        description: "방이 owner의 각 메시지 앞에 붙이는 기분 emoji. 없음이면 text만 보낸다. message.send가 mood를 받으면 그 값을 쓴다.",
        values: [
          { value: "none", label: "없음" }, { value: "glad", label: "😊 기쁨" }, { value: "fine", label: "🙂 괜찮음" }, { value: "worried", label: "😟 걱정" },
          { value: "upset", label: "😠 화남" }, { value: "thankful", label: "🙏 고마움" }, { value: "excited", label: "🤩 신남" },
        ],
      },
      // C240: the Toggle sample `진행 보고 보이기` of the room design v19 (Components.dc.html, `필요하면 방 설정에서만 쓴다`).
      {
        component: "Toggle", label: "진행 보고 보이기", key: "reports", default: true,
        description: "끄면 대화에 member의 진행 보고 말풍선을 그리지 않는다. 멤버 섹션의 진행 Badge는 그대로다.",
      },
    ]);
  });
});
