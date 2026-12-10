// The summon trigger of the room (C3-1) and the arrangement after it (C4). A change of the members summons the starting members with
// summonMembers, then arranges the members that opened with arrangeMembers. The plugin of each member is the plugin of its definition.
import { arrangeMembers, type ArrangementPort, type ArrangementState, type ArrangementStatus, type Member } from "./arrangement";
import { summonMembers, type LaunchOptions, type MemberDefinition, type SummonDeps } from "./summon";

export interface TriggerDeps {
  summon: SummonDeps;
  arrange: ArrangementPort;
  arrangeWith?: (members: Member[]) => Promise<ArrangementState>;
  status: ArrangementStatus;
}

// Summons the starting members and arranges the opened ones. A refused summon rejects with its text and arranges nothing.
export async function summonAndArrange(
  deps: TriggerDeps,
  definitions: MemberDefinition[],
  starting: string[],
  options: (definition: MemberDefinition) => Promise<LaunchOptions>,
): Promise<ArrangementState> {
  const summoned = await summonMembers(deps.summon, { definitions, starting, options });
  const members: Member[] = summoned.map((member) => {
    const definition = definitions.find((entry) => entry.id === member.id);
    if (definition === undefined) throw new Error(`summoned member ${member.id} has no definition`);
    return { plugin: definition.plugin, session: member.session, title: definition.name };
  });
  if (members.length === 0) {
    deps.status.set({ state: "idle" });
    return { state: "idle" };
  }
  if (deps.arrangeWith !== undefined) {
    const arranged = await deps.arrangeWith(members);
    deps.status.set(arranged);
    return arranged;
  }
  return arrangeMembers(deps.arrange, members, deps.status);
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
