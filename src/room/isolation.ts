// The isolation of a member program from the personal settings of the person (docs/spec/room.md#isolation). A member CLI loads the
// user-level instructions of the person unless its arguments exclude them. The room asks agents for the isolation arguments of the kind
// of a member with the option isolation of agents.definition.launch (agents docs/spec/definitions.md#soul-sessions), and this list names
// the kinds for which it asks. A CLI outside the list starts unchanged, and the transport status names the member as not isolated.
const ISOLATED_KINDS: ReadonlySet<string> = new Set(["claude"]);

// Whether the room isolates the member program; the kind is the base name of program.
export function isolatedProgram(program: string): boolean {
  return ISOLATED_KINDS.has(program.split("/").at(-1) ?? program);
}
