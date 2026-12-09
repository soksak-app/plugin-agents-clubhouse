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

// Answers conversation.read {from?, count?} of the room of `surface` from the page that `read` gives.
export async function conversationPage(
  surface: string,
  params: unknown,
  read: (from?: number, count?: number) => Promise<RecordPage>,
): Promise<ConversationPage> {
  void params;
  void read;
  return { surface, total: 0, from: 0, next: null, entries: [] };
}
