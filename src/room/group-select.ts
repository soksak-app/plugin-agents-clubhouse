// The group select of the room head (docs/spec/room.md#header).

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
}
