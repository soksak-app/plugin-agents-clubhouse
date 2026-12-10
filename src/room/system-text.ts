// The lines that the room draws for itself, in the language of the page (C233, docs/spec/room.md#conversation-view). The record keeps
// the English text of each line, which the members read and summary.ts reads (C229); the view draws the translation that this module
// gives. A line that it does not know is drawn as the record has it.
import { t, tp, type I18nKey } from "../i18n";
import type { WaitingMember } from "./conversation-status";
import type { NoteKind } from "./bubbles";

// The record lines of the room with their keys: a line matches the pattern of its key, whose groups are the values of the key.
const LINES: { key: I18nKey; pattern: RegExp; names: string[] }[] = [
  { key: "systemSettled", pattern: /^the conversation settled$/u, names: [] },
  { key: "systemStopped", pattern: /^the conversation ended: the owner stopped it$/u, names: [] },
  { key: "systemWaitsOwner", pattern: /^the conversation waits for the owner to answer (.+)$/su, names: ["names"] },
  { key: "systemResumed", pattern: /^the owner resumed the conversation: go on from where it stopped$/u, names: [] },
  { key: "systemRelayFailed", pattern: /^the relay failed: (.*)$/su, names: ["error"] },
  {
    key: "systemNewSession",
    pattern: /^@(\S+) starts a new session: its folder (.+) left the repository (.+), and its worktree (.+) stays$/su,
    names: ["name", "cwd", "root", "worktree"],
  },
  { key: "systemNoWorktree", pattern: /^@(\S+) works in (.+) without a worktree$/su, names: ["name", "cwd"] },
  {
    key: "systemMemoryIndex",
    pattern: /^the memory index (.+) has (\d+) lines, over (\d+); move pages into topic folders$/su,
    names: ["index", "lines", "limit"],
  },
];

export function systemText(text: string, lang: string): string {
  for (const line of LINES) {
    const found = line.pattern.exec(text);
    if (found === null) continue;
    return tp(line.key, lang, Object.fromEntries(line.names.map((name, at) => [name, found[at + 1]])));
  }
  return text;
}

const STEPS: Record<string, I18nKey> = {
  protocol: "waitProtocol",
  turn: "waitTurn",
  answer: "waitAnswer",
};

const PROGRAMS: Record<string, I18nKey> = {
  idle: "programIdle",
  working: "programWorking",
  blocked: "programBlocked",
  ended: "programEnded",
};

// The line of a waiting member without its counter: the step, `idle without answer` for an answer whose program is idle (waitLabel of
// conversation-status.ts), and the program state.
export function waitText(name: string, wait: Pick<WaitingMember, "step" | "program">, lang: string): string {
  const step = wait.step === "answer" && wait.program === "idle" ? t("waitIdleNoAnswer", lang) : t(STEPS[wait.step], lang);
  const program = t(wait.program === null ? "programUnknown" : PROGRAMS[wait.program], lang);
  return tp("waitingFor", lang, { name, step, program });
}

// The note of a claim or a release under the name of its member: its kind and its paths.
export function noteText(note: { kind: NoteKind; text: string }, lang: string): string {
  return `${t(note.kind === "claim" ? "noteClaim" : "noteRelease", lang)} · ${note.text}`;
}
