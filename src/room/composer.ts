// The message input of the composer (docs/spec/room.md#mood): a field of at least two lines (C226) that grows to the lines of its
// placeholder, so the placeholder shows whole at any width (C232).

// The lines of the message input; the field grows with its text up to the height of the composer rule.
export const COMPOSER_ROWS = 2;

export function createMessageInput(doc: Document, placeholder: string): HTMLTextAreaElement {
  const input = doc.createElement("textarea");
  input.rows = COMPOSER_ROWS;
  input.placeholder = placeholder;
  return input;
}

// The field of the message input (C232): the input and the hint of its placeholder in one cell of a grid. The hint has the box metrics
// of the input (the kit classes of a multi-line input), wraps at its width and sets the height of the cell, to which the input
// stretches; ROOM_CSS draws the placeholder of the input transparent and shows the hint only while the input shows its placeholder.
export function createMessageField(doc: Document, placeholder: string): { field: HTMLElement; input: HTMLTextAreaElement; hint: HTMLElement } {
  const field = doc.createElement("div");
  field.className = "ch-field";
  const input = createMessageInput(doc, placeholder);
  const hint = doc.createElement("div");
  hint.className = "set-input set-input--multi ch-hint";
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = placeholder;
  field.append(input, hint);
  return { field, input, hint };
}
