// The follow mode of the conversation (docs/spec/room.md#follow-mode). Core scrolls the conversation list of the spec surface itself
// and reports its view with ui.scrolled {first, visible, length, atEnd} (core docs/spec/plugin-ui.md#messages): the room follows
// while the last row is visible, which the list keeps by `stick: "end"`, and in reading mode the unseen count is the number of rows
// below the visible ones. The pill command asks core for the end with ui.scroll; the next ui.scrolled reports the view that results.
export interface FollowState {
  following: boolean;
  unseen: number;
}

/** The view of the conversation list that core reports with ui.scrolled. */
export interface ScrolledView {
  first: number;
  visible: number;
  length: number;
  atEnd: boolean;
}

export interface FollowView {
  // Asks core to show the end of the conversation list (ui.scroll).
  scrollToEnd(): void;
  // Runs after each change of the state.
  changed(state: FollowState): void;
}

export interface Follow {
  // The view that core reported.
  scrolled(view: ScrolledView): void;
  // The pill command: asks core for the end of the list and returns the state that core reported last.
  bottom(): FollowState;
  state(): FollowState;
}

export function createFollow(view: FollowView): Follow {
  // default: before core reports a view the list is at its end, where it mounts.
  let last: ScrolledView | null = null;
  const state = (): FollowState =>
    last === null || last.atEnd ? { following: true, unseen: 0 } : { following: false, unseen: Math.max(0, last.length - last.first - last.visible) };
  return {
    scrolled(next) {
      const before = JSON.stringify(state());
      last = { first: next.first, visible: next.visible, length: next.length, atEnd: next.atEnd };
      if (JSON.stringify(state()) !== before) view.changed(state());
    },
    bottom() {
      view.scrollToEnd();
      return state();
    },
    state,
  };
}
