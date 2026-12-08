// The group select of the room head (docs/spec/room.md#header).

// The group select of the head: a box that holds the name of the selected group in a text, which ends with an ellipsis when it does
// not fit, and the select over it without its own drawing, which the person presses (C231). A select cuts its text without an ellipsis
// in WebKit, so the box draws the name and the select takes the choice; the name follows each fill and each choice.
export function createGroupSelect(doc: Document): { box: HTMLElement; select: HTMLSelectElement; name: HTMLElement } {
  const box = doc.createElement("div");
  box.className = "ch-group-box";
  const name = doc.createElement("span");
  name.className = "ch-group-name";
  name.setAttribute("aria-hidden", "true");
  const select = doc.createElement("select");
  select.className = "ch-group";
  select.addEventListener("change", () => showName(select));
  box.append(name, select);
  return { box, select, name };
}

// Writes the text of the selected option into the name text of the box of the select, when the select has one.
function showName(select: HTMLSelectElement): void {
  const name = select.parentElement?.querySelector(":scope > .ch-group-name");
  if (name) name.textContent = select.selectedOptions[0]?.textContent ?? "";
}

// Fills the group select with the groups of the agents plugin in identifier order, each by its name, after the placeholder option, which
// is selected while the room has no assigned group and cannot be chosen (docs/spec/room.md#header). Without any group the placeholder
// option is the only entry and states that the project has no group, with the empty text (C167).
export function fillGroupSelect(select: HTMLSelectElement, groups: Readonly<Record<string, { name: string }>>, assigned: string | null, placeholder: string, empty: string): void {
  const first = document.createElement("option");
  first.value = "";
  first.textContent = Object.keys(groups).length === 0 ? empty : placeholder;
  first.disabled = true;
  const options = Object.keys(groups).sort().map((id) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = groups[id].name;
    return option;
  });
  select.replaceChildren(first, ...options);
  select.value = assigned !== null && assigned in groups ? assigned : "";
  select.title = select.selectedOptions[0]?.textContent ?? "";
  showName(select);
}
