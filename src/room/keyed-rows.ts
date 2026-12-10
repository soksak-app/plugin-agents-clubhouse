// The rows of the conversation view by key (C250, docs/spec/room.md#conversation-view). A key holds everything that a row draws, so a
// row whose key stays keeps its element, and a draw builds only the rows whose key is new. The container then holds the rows in the
// given order: a kept element moves only when it stands at another place, and the elements of the rows that left are removed.

export interface KeyedRow {
  key: string;
  build: () => HTMLElement;
}

export interface KeyedRows {
  // Draws the rows into the container and returns the number of rows that this draw built.
  draw(container: HTMLElement, rows: readonly KeyedRow[]): number;
  // The rows built since the start.
  built(): number;
}

export function createKeyedRows(): KeyedRows {
  // The elements of the last draw by key; a key that stood twice keeps its elements in order.
  let drawn = new Map<string, HTMLElement[]>();
  let total = 0;
  return {
    draw(container, rows) {
      const next = new Map<string, HTMLElement[]>();
      const elements: HTMLElement[] = [];
      let built = 0;
      for (const row of rows) {
        const kept = drawn.get(row.key);
        let element = kept?.shift();
        if (element === undefined) {
          element = row.build();
          built += 1;
        }
        elements.push(element);
        const list = next.get(row.key);
        if (list === undefined) next.set(row.key, [element]);
        else list.push(element);
      }
      elements.forEach((element, at) => {
        const present = container.children[at];
        if (present !== element) container.insertBefore(element, present ?? null);
      });
      while (container.children.length > elements.length) container.lastElementChild!.remove();
      drawn = next;
      total += built;
      return built;
    },
    built: () => total,
  };
}
