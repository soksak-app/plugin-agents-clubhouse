// The message input of the composer (docs/spec/room.md#mood): a field of two lines, so the placeholder of the room shows whole (C226).

// The lines of the message input; the field grows with its text up to the height of the composer rule.
export const COMPOSER_ROWS = 2;

export function createMessageInput(doc: Document, placeholder: string): HTMLTextAreaElement {
  const input = doc.createElement("textarea");
  input.rows = COMPOSER_ROWS;
  input.placeholder = placeholder;
  return input;
}
