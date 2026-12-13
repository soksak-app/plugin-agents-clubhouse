// The tree of the member section (C205, docs/spec/room.md#member-section, decision D16): ui/members.json, which core draws from generic
// kinds, so the MemberRow of the room design v19 (`.mrow`: a state dot, the name and a Badge) is a composition of the room spec and the
// section draws no part of its own. A press on a row that a tab shows runs member.show with its member; a row that no tab shows has no
// press, so a press is never refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPOSITIONS, MEMBERS_SPEC } from "./room-spec";

const P = "soksak-plugin-agents-clubhouse";

describe("ui/members.json", () => {
  it("is the head, the empty text and the List of the member rows", () => {
    expect(MEMBERS_SPEC).toMatchObject({ kind: "Column", children: [
      { kind: "Text", props: { text: "/head" } },
      { kind: "Text", props: { text: "/emptyText" }, when: { eq: ["/empty", true] } },
      COMPOSITIONS.memberSection,
    ] });
    expect(COMPOSITIONS.memberSection).toEqual({ kind: "List", id: "members", item: COMPOSITIONS.memberRow });
  });

  it("presses a shown row to run member.show with its member, and draws a row that no tab shows without a press", () => {
    const row = COMPOSITIONS.memberRow as { kind: string; on: string; cases: Record<string, Record<string, unknown>>; default: Record<string, unknown> };
    expect(row).toMatchObject({ kind: "Switch", on: "item:/shown" });
    expect(row.cases.true).toMatchObject({ kind: "Card", expose: `${P}.member`, press: { command: `${P}.member.show`, params: { member: "item:/id" } } });
    expect(row.default).toMatchObject({ kind: "Card", expose: `${P}.member` });
    expect(row.default.press).toBeUndefined();
    // Both cases draw the same line: the state Dot, the name, the Badge of the state and the problem of a failed row.
    expect(row.cases.true!.children).toEqual(row.default.children);
    expect(JSON.stringify(row.default.children)).toContain('{"kind":"Dot","props":{"state":"item:/dot"}}');
    expect(JSON.stringify(row.default.children)).toContain('{"kind":"Badge","props":{"text":"item:/badgeText","tone":"item:/tone"},"when":{"not":{"empty":"item:/badgeText"}}}');
    expect(JSON.stringify(row.default.children)).toContain('"text":"item:/detail"');
  });

  // The tones of a Card are its sides and states, not the tones of a Badge, and core refuses any other value
  // (core docs/spec/components/generic.json, genericCard); the state of a member shows in its Dot and its Badge (C279).
  it("gives the Card of a row no tone, because a Badge tone is none of a Card", () => {
    const row = COMPOSITIONS.memberRow as unknown as { cases: Record<string, { props?: object }>; default: { props?: object } };
    for (const card of [row.cases.true!, row.default]) expect(card.props ?? {}).not.toHaveProperty("tone");
  });

  it("is the tree of MEMBERS_SPEC of src/room/room-spec.ts, and the section is the spec surface members", () => {
    expect(JSON.parse(readFileSync(new URL("../../ui/members.json", import.meta.url), "utf8"))).toEqual(MEMBERS_SPEC);
    const manifest = JSON.parse(readFileSync(new URL("../../plugin.json", import.meta.url), "utf8"));
    expect(manifest.ui.surfaces.members).toEqual({ spec: "ui/members.json" });
    expect(manifest.sections).toEqual([{ id: `${P}.members`, name: "멤버", composition: { kind: "spec", ui: "members" }, height: "fill" }]);
  });
});
