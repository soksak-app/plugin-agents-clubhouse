// The summon trigger of the room (C3-1) and the arrangement after it (C4). A change of the members summons the starting members with
// summonMembers, then arranges the members that opened with arrangeMembers. The plugin of each member is the plugin of its definition.
import { arrangeMembers, type ArrangementPort, type ArrangementState, type ArrangementStatus, type Member } from "./arrangement";
import { summonMembers, type LaunchValues, type MemberDefinition, type SessionSize, type SummonDeps } from "./summon";

export interface TriggerDeps {
  summon: SummonDeps;
  arrange: ArrangementPort;
  // The arrangement in the mode that arrangement.set chose (C211, docs/spec/room.md#arrangement-choice), which takes the place of
  // arrangeMembers when it is given.
  arrangeWith?: (members: Member[]) => Promise<ArrangementState>;
  status: ArrangementStatus;
  // The measured card size of the room for the sessions that open (core docs/spec/plugins.md#owned-sessions); it waits for a
  // positive size.
  size: () => Promise<SessionSize>;
}

// Summons the starting members and arranges the opened ones. A refused summon rejects with its text and arranges nothing.
export async function summonAndArrange(
  deps: TriggerDeps,
  definitions: MemberDefinition[],
  starting: string[],
  launch: (definition: MemberDefinition) => Promise<LaunchValues>,
): Promise<ArrangementState> {
  const summoned = await summonMembers(deps.summon, { definitions, starting, size: deps.size, launch });
  const members: Member[] = summoned.map((member) => {
    const definition = definitions.find((entry) => entry.id === member.id);
    if (definition === undefined) throw new Error(`summoned member ${member.id} has no definition`);
    return { plugin: definition.plugin, session: member.session, title: definition.name };
  });
  if (members.length === 0) {
    deps.status.set({ state: "idle" });
    return { state: "idle" };
  }
  if (deps.arrangeWith === undefined) return arrangeMembers(deps.arrange, members, deps.status);
  const value = await deps.arrangeWith(members);
  deps.status.set(value);
  return value;
}

// Runs each task after the previous one has settled, so two changes of the members never interleave their summons and arrangements.
// A failed task does not stop the next one.
export function serialRunner(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}
