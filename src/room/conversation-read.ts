// The command conversation.read of the room (C252, docs/spec/room.md#record-file): a page of the room record by record index, as
// agents.session.read answers a page of the items of a session.
import type { RecordPage } from "./room-record";

export interface ConversationPage {
  surface: string;
  total: number;
  from: number;
  next: number | null;
  entries: { record: number; speaker: string; text: string; at: number | null; elapsedMs: number | null; index: string | null }[];
}

// Answers conversation.read {from?, count?} of the room of `surface` from the page that `read` gives; `read` refuses a `from` or a
// `count` out of range.
export async function conversationPage(
  surface: string,
  params: unknown,
  read: (from?: number, count?: number) => Promise<RecordPage>,
): Promise<ConversationPage> {
  if (params !== null && params !== undefined && (typeof params !== "object" || Array.isArray(params))) {
    throw new Error(`conversation.read params must be an object, got ${JSON.stringify(params)}`);
  }
  const { from, count } = (params ?? {}) as { from?: number; count?: number };
  const page = await read(from, count);
  return {
    surface,
    total: page.total,
    from: page.from,
    next: page.next,
    entries: page.entries.map(({ record, speaker, text, at, elapsedMs, index }) => ({ record, speaker, text, at, elapsedMs, index })),
  };
}
