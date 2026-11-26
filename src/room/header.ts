// The header of the room (docs/spec/room.md#header): the tab shows the plugin name, so the header holds only the member cards in a grid
// of equal columns that uses the whole width, and a grid of three rows or more folds to its first two rows. The status bar, which the
// page puts directly above the composer, holds the group select, the mode buttons and the transport status.

// The smallest width of a member card and the gap between the cards, in points.
const CARD_MIN = 150;
const GAP = 5;
// The rows that a folded grid keeps, and the rows from which the grid can fold.
const FOLDED_ROWS = 2;
const FOLD_ROWS = 3;

export const HEADER_CSS = `
.st-bar{display:flex;flex-direction:column;gap:4px;box-sizing:border-box;padding:3px var(--toolbar-pad-x,8px);border-bottom:1px solid rgba(127,127,127,.2);flex:0 0 auto;min-width:0}
.st-bar:has(.st-grid:empty){display:none}
.st-group{flex:0 0 auto;font:inherit;font-size:11px;max-width:180px;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.28);border-radius:6px;padding:1px 4px}
.st-grid{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));grid-auto-rows:1fr;gap:${GAP}px;min-width:0}
.st-grid:empty{display:none}
.st-grid>[hidden]{display:none!important}
.st-fold{align-self:flex-end;appearance:none;border:0;background:transparent;color:var(--fg3,#888);font:inherit;font-size:11px;padding:0 2px;cursor:pointer;white-space:nowrap}
.st-kib{display:inline-flex;border-radius:8px;overflow:hidden;border:1px solid rgba(127,127,127,.28);flex:0 0 auto}
.st-kib button{appearance:none;border:0;background:transparent;color:inherit;opacity:.6;font:inherit;font-size:11px;padding:3px 9px;cursor:pointer;white-space:nowrap}
.st-kib button.on{opacity:1;background:rgba(127,127,127,.2);font-weight:700}
.st-statusbar{display:flex;align-items:center;gap:8px;padding:3px var(--toolbar-pad-x,8px);min-width:0;flex:0 0 auto}
.st-status{margin-left:auto;font-size:11px;color:var(--fg3,#888);flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

// The columns of the member grid in a width: as many as cards of CARD_MIN points fit with their gaps, and at least one.
export function gridColumns(width: number): number {
  if (!Number.isFinite(width) || width < 0) throw new Error(`the member grid width must be a number of 0 or more, got ${width}`);
  return Math.max(1, Math.floor((width + GAP) / (CARD_MIN + GAP)));
}

// The rows of the member grid for a number of cards in a number of columns.
export function gridRows(cards: number, columns: number): number {
  return Math.ceil(cards / columns);
}

export interface RoomHeader {
  bar: HTMLElement;
  // The group select at the left of the status bar (C140, C149).
  group: HTMLSelectElement;
  grid: HTMLElement;
  fold: HTMLButtonElement;
  // The mode buttons right of the group select (C154, docs/spec/room.md#modes).
  modes: HTMLElement;
  // The line above the composer, which holds the group select, the mode buttons and the transport status.
  statusBar: HTMLElement;
  status: HTMLElement;
  // Shows the transport status.
  setStatus(text: string): void;
  // Lays out the member cards of the grid for its width: the columns, the fold button and, while folded, the cards of the first two rows.
  layout(width: number, folded: boolean): void;
}

export function createRoomHeader(status: string, labels: { fold: string; unfold: string }): RoomHeader {
  const bar = part("div", "st-bar");
  const group = part("select", "st-group") as HTMLSelectElement;
  const grid = part("div", "st-grid");
  const fold = part("button", "st-fold") as HTMLButtonElement;
  fold.type = "button";
  fold.hidden = true;
  bar.append(grid, fold);
  const statusBar = part("div", "st-statusbar");
  const statusEl = part("span", "st-status");
  const modes = part("div", "st-kib");
  statusBar.append(group, modes, statusEl);
  const setStatus = (text: string): void => {
    statusEl.textContent = text;
    statusEl.title = text;
  };
  setStatus(status);
  const layout = (width: number, folded: boolean): void => {
    const columns = gridColumns(width);
    grid.style.setProperty("--cols", String(columns));
    const cards = [...grid.children] as HTMLElement[];
    const foldable = gridRows(cards.length, columns) >= FOLD_ROWS;
    fold.hidden = !foldable;
    fold.textContent = folded ? labels.unfold : labels.fold;
    for (const [index, card] of cards.entries()) card.hidden = foldable && folded && index >= FOLDED_ROWS * columns;
  };
  return { bar, group, grid, fold, modes, statusBar, status: statusEl, setStatus, layout };
}

function part(tag: string, cls: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = cls;
  return node;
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
}
