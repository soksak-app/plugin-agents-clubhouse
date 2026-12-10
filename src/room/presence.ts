export type RoomPresenceState = "present" | "absent" | "unknown";

type RecordValue = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);

function storedNodeHasTab(node: unknown, surface: string): boolean | null {
  if (!isRecord(node)) return node === undefined ? false : null;
  if (node.box !== undefined) {
    if (node.box === surface) return true;
    return storedNodeHasTab(node.inner, surface);
  }
  if (node.cut !== undefined) {
    if (!Array.isArray(node.kids)) return null;
    for (const child of node.kids) {
      if (!isRecord(child)) return null;
      const found = storedNodeHasTab(child.node, surface);
      if (found === true) return true;
      if (found === null) return null;
    }
    return false;
  }
  const data = node.data;
  if (data === undefined) return false;
  if (!isRecord(data)) return null;
  const tabs = data.tabs;
  if (tabs === undefined) return false;
  if (!Array.isArray(tabs)) return null;
  for (const tab of tabs) {
    if (!isRecord(tab) || typeof tab.id !== "string") return null;
    if (tab.id === surface) return true;
  }
  return false;
}

function gridHasTab(grid: unknown, surface: string): boolean | null {
  if (grid === null) return false;
  if (!isRecord(grid) || !Array.isArray(grid.cards)) return null;
  for (const card of grid.cards) {
    if (!isRecord(card) || !Array.isArray(card.tabs)) return null;
    for (const tab of card.tabs) {
      if (!isRecord(tab) || typeof tab.tab !== "string") return null;
      if (tab.tab === surface) return true;
    }
  }
  if (grid.layers !== undefined) {
    if (!Array.isArray(grid.layers)) return null;
    for (const layer of grid.layers) {
      if (!isRecord(layer) || typeof layer.tab !== "string") return null;
      if (layer.tab === surface) return true;
    }
  }
  return false;
}

function projectHasTab(project: unknown, surface: string): boolean | null {
  if (!isRecord(project) || !Array.isArray(project.spaces) || project.spaces.length === 0) return null;
  for (const space of project.spaces) {
    if (!isRecord(space) || !isRecord(space.layout) || !isRecord(space.layout.state) || space.layout.state.root === undefined) return null;
    const found = storedNodeHasTab(space.layout.state.root, surface);
    if (found === true) return true;
    if (found === null) return null;
    const layers = space.layout.layers ?? [];
    if (!Array.isArray(layers)) return null;
    for (const layer of layers) {
      if (!isRecord(layer) || typeof layer.id !== "string") return null;
      if (layer.id === surface) return true;
    }
  }
  return false;
}

/**
 * The presence of a room (docs/spec/room.md#restart): present while its tab is in the live grid of the window (`core.grid`, its cards
 * or its layers) or in the saved layout of a project (`core.projects`, the state root or the layers of a space). A missing or malformed
 * value is unknown, not absent, so the service never ends the resources of a room from incomplete status data.
 */
export function roomPresence(surface: string, grid: unknown, projects: unknown): RoomPresenceState {
  const live = gridHasTab(grid, surface);
  if (live === true) return "present";
  if (live === null || !Array.isArray(projects)) return "unknown";

  let knownProject = false;
  for (const project of projects) {
    if (!isRecord(project) || typeof project.root !== "string") return "unknown";
    const saved = projectHasTab(project, surface);
    if (saved === true) return "present";
    if (saved === null) return "unknown";
    knownProject = true;
  }
  return knownProject ? "absent" : "unknown";
}
