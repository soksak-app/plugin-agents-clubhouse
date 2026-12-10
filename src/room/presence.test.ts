import { describe, expect, it } from "vitest";
import { roomIsPresentCandidate } from "./presence";

type SavedProject = {
  root: string;
  spaces: { layout: { state: unknown; layers: { id: string }[] } }[];
};

const project = (root: string, tab: string): SavedProject => ({
  root,
  spaces: [
    {
      layout: {
        state: { root: { card: "card-1", data: { tabs: [{ id: tab }] } } },
        layers: [],
      },
    },
  ],
});

describe("room presence candidate (C213)", () => {
  it("keeps a room present in the live grid even when no member session is listed", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [{ tabs: [{ tab: "room-tab" }] }] }, [])).toBe("present");
  });

  it("finds the room tab in a saved layout after its project is switched away", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [project("/work/room", "room-tab"), project("/work/other", "other-tab")])).toBe("present");
  });

  it("counts a room tab in a layer in a saved project layout", () => {
    const saved = project("/work/room", "other-tab");
    saved.spaces[0].layout.layers = [{ id: "room-tab" }];
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [saved])).toBe("present");
  });

  it("does not mistake an ended or unrelated member session for room presence", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [project("/work/room", "different-tab")])).toBe("absent");
  });

  it("does not call a malformed grid absent before reading project snapshots", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: "unknown" }, [project("/work/room", "room-tab")])).toBe("unknown");
  });

  it("does not call a missing project layout absent", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [{ root: "/work/room", spaces: [] }])).toBe("unknown");
  });

  it("does not call an unlisted project absent without a complete project root", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [{ root: "/work/other" }, { spaces: [] }])).toBe("unknown");
  });

  it("recognizes the room tab in any project snapshot instead of requiring its members", () => {
    expect(roomIsPresentCandidate("room-tab", { cards: [] }, [project("/work/room", "room-tab"), project("/work/other", "other-tab")])).toBe("present");
  });
});
