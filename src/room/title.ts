// The tab title of a room (C149, docs/spec/room.md#header): the plugin name and the name of the assigned group, or the plugin name without
// a group. tab.title takes 1 to 256 characters without control characters (core docs/spec/plugins.md), so the group name loses its
// control characters and a longer title ends with an ellipsis at 256 characters.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const LIMIT = 256;

export function roomTitle(groupName: string | null, pluginName: string): string {
  const shown = groupName?.replace(CONTROL, "") ?? "";
  const title = shown.length === 0 ? pluginName : `${pluginName} · ${shown}`;
  const characters = [...title];
  return characters.length <= LIMIT ? title : `${characters.slice(0, LIMIT - 1).join("")}…`;
}

// The longest name of a group card in core: 1 to 40 Unicode scalar values after the white space at both ends is removed
// (core docs/spec/groups.md, core.group.rename).
const GROUP_NAME_LIMIT = 40;
// The name of a group card without an assigned group, or without a name that holds a character.
export const DEFAULT_GROUP_NAME = "Room";

// The name of the group card of the room: the name of its assigned group (C245, A2 of the room design v19, `.ghead` `moai`), without control
// characters and the white space at both ends, ended with an ellipsis at 40 characters; Room without one.
export function groupCardName(groupName: string | null): string {
  const shown = (groupName ?? "").replace(CONTROL, "").trim();
  if (shown.length === 0) return DEFAULT_GROUP_NAME;
  const characters = [...shown];
  return characters.length <= GROUP_NAME_LIMIT ? shown : `${characters.slice(0, GROUP_NAME_LIMIT - 1).join("")}…`;
}
