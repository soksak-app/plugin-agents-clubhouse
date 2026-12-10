// The submit queue sends each line through its provided sender after the prior line resolves.
import { describe, expect, it, vi } from "vitest";
import { createSubmitQueue } from "./submit-queue";

describe("createSubmitQueue", () => {
  it("sends ordered lines through the requested input and marks them accepted", async () => {
    const sent: unknown[][] = [];
    const send = vi.fn(async (session: string, input: "send" | "sendnow", text: string) => {
      sent.push([session, input, text]);
    });
    const queue = createSubmitQueue(send);
    const accepted: string[] = [];
    const first = queue.submit("s-1", () => ({ text: "first", accepted: () => accepted.push("first") }));
    const second = queue.submit("s-1", () => ({ text: "owner", input: "sendnow", accepted: () => accepted.push("owner") }));
    await Promise.all([first, second]);
    expect(sent).toEqual([["s-1", "send", "first"], ["s-1", "sendnow", "owner"]]);
    expect(accepted).toEqual(["first", "owner"]);
  });

  it("does not send or mark accepted when build gives no line", async () => {
    const send = vi.fn();
    const queue = createSubmitQueue(send);
    const accepted = vi.fn();
    await expect(queue.submit("s-1", () => null)).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
  });
});
