// The work reports and the path claims of the members (docs/spec/room.md#work-reports). A member reports, claims and releases with the
// member key that its key line gave it, which names the member, and its turn goes on (C221). The key is a measure until core gives a
// command the session of its caller (core F1999); it proves nothing that the token of a turn proved more, and nothing else of the room
// depends on it. Each report, claim and release is a record line of the member,
// `(report) <text>`, `(claim) <paths>` or `(release) <paths>`, which each other member reads in its next turn line
// (docs/spec/room.md#conversation-first). The room injects an owner line that the owner sent during a relay, as an owner instruction,
// into each working session, and into a blocked session when the event of core.sessions shows it working again, with
// core.session.sendnow to a session that declares sendNow and with core.session.send otherwise (docs/spec/room.md#owner-follow-up). The room decides each claim at once in the
// handler, which runs to its end before another handler, so two overlapping claims never both succeed. The claims of a member are released
// when a turn of the member closes.
import { declaresSendNow, sessionProgram } from "./session-channel";
import type { OpenToken } from "./answer";
import type { RoomRecord } from "./room-record";
import type { SubmitQueue } from "./submit-queue";

export const REPORT_COMMAND = "soksak-plugin-agents-clubhouse.report";
export const CLAIM_COMMAND = "soksak-plugin-agents-clubhouse.claim";
export const RELEASE_COMMAND = "soksak-plugin-agents-clubhouse.release";

// The preface of the injected line that holds an owner line, which the owner sent during the relay (docs/spec/room.md#owner-follow-up).
export const OWNER_INJECT_TEXT = "[@clubhouse] 방장의 새 지시야. 하던 작업에 반영하고 다음 답에서 답해.";

export interface WorkMember {
  id: string;
  session: string;
}

export interface WorkPorts {
  // The member of a member key; it throws the refusal of any other value.
  memberOf(key: unknown): string;
  lines: SubmitQueue;
  // The current value of core.sessions.
  sessions(): unknown;
  report(where: string, text: string): void;
}

export interface WorkReports {
  reportCommand(params: unknown): { member: string };
  claim(params: unknown): { member: string; paths: string[] };
  release(params: unknown): { member: string; paths: string[] };
  // Releases the claims of the member of a closed turn token.
  closed(token: OpenToken): void;
  // Marks the last record line, an owner line that the owner sent during a relay, as a follow-up and injects it.
  followUp(): void;
  // Injects the unsent lines into each working session whose unsent lines hold a follow-up; the room calls it at each value of
  // core.sessions.
  inject(): void;
  // The claimed paths and their members.
  claims(): { path: string; member: string }[];
}

const overlaps = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

function pathsOf(params: unknown): string[] {
  const paths = (params as { paths?: unknown } | null)?.paths;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === "string" && path.trim() !== "")) {
    throw new Error(`paths must be a non-empty array of non-empty strings, got ${JSON.stringify(paths)}`);
  }
  return [...new Set(paths.map((path: string) => path.trim().replace(/\/+$/, "")))];
}

// `members` gives the sessions of the delivery: the checked members whose session core.sessions lists and that received the protocol.
export function createWorkReports(ports: WorkPorts, record: RoomRecord, members: () => WorkMember[]): WorkReports {
  const claimed = new Map<string, { member: string }>();
  const injecting = new Set<string>();
  // The record indexes of the owner lines that the owner sent during a relay.
  const followUps = new Set<number>();
  const inject = (): void => {
    let value: unknown;
    try {
      value = ports.sessions();
    } catch (error) {
      ports.report("room report", error instanceof Error ? error.message : String(error));
      return;
    }
    for (const member of members()) {
      const session = member.session;
      if (injecting.has(session)) continue;
      if (!record.unsent(session, member.id).some((index) => followUps.has(index))) continue;
      let state;
      try {
        state = sessionProgram(value, session);
      } catch {
        // A session that core.sessions no longer lists has left the delivery.
        continue;
      }
      let now: boolean;
      try {
        now = declaresSendNow(value, session);
      } catch (error) {
        ports.report("room report", `member ${member.id}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      // An idle session receives the lines with its next line, and a blocked session waits for the event that ends the block.
      if (state !== "working") continue;
      injecting.add(session);
      ports.lines
        .submit(session, () => {
          const lines = record.pending(session, member.id);
          if (lines === null) {
            // Every unsent line is a line of its own member, which it gave, or another line sent them first, so nothing is left to send.
            record.markSent(session, record.length(session));
            return null;
          }
          return { text: `${OWNER_INJECT_TEXT} | ${lines.text}`, input: now ? "sendnow" : "send", count: lines.count, accepted: () => record.markSent(session, lines.count) };
        })
        .then(
          () => true,
          (error: unknown) => {
            ports.report("room report", `member ${member.id}: ${error instanceof Error ? error.message : String(error)}`);
            return false;
          },
        )
        .then((submitted) => {
          injecting.delete(session);
          // A follow-up added while the line was built goes next; a refused submit waits for the next value of core.sessions.
          if (submitted) inject();
        });
    }
  };
  const releaseOf = (member: string, paths: string[]): void => {
    for (const path of paths) claimed.delete(path);
    record.append(member, `(release) ${paths.join(", ")}`);
  };
  const memberOf = (params: unknown): string => ports.memberOf((params as { key?: unknown } | null)?.key);
  return {
    reportCommand(params) {
      const member = memberOf(params);
      const text = (params as { text?: unknown }).text;
      if (typeof text !== "string" || text.trim() === "") throw new Error(`text must be a non-empty string, got ${JSON.stringify(text)}`);
      // The room sees no file write, so it checks the paths that a report names: each must lie in a claim of the reporter.
      const named = (params as { paths?: unknown }).paths === undefined ? [] : pathsOf(params);
      const covered = (path: string): boolean =>
        [...claimed].some(([held, owner]) => owner.member === member && (path === held || path.startsWith(`${held}/`)));
      const unclaimed = named.filter((path) => !covered(path));
      if (unclaimed.length > 0) throw new Error(`paths ${unclaimed.join(", ")} are not claimed by ${member}`);
      record.append(member, `(report) ${text}${named.length > 0 ? ` [${named.join(", ")}]` : ""}`);
      return { member };
    },
    claim(params) {
      const member = memberOf(params);
      const paths = pathsOf(params);
      for (const path of paths) {
        for (const [held, owner] of claimed) {
          if (owner.member !== member && overlaps(path, held)) throw new Error(`paths ${path} are claimed by ${owner.member}`);
        }
      }
      for (const path of paths) claimed.set(path, { member });
      record.append(member, `(claim) ${paths.join(", ")}`);
      return { member, paths };
    },
    release(params) {
      const member = memberOf(params);
      const paths = pathsOf(params);
      for (const path of paths) {
        if (claimed.get(path)?.member !== member) throw new Error(`path ${path} is not claimed by ${member}`);
      }
      releaseOf(member, paths);
      return { member, paths };
    },
    closed(token: OpenToken) {
      const paths = [...claimed].filter(([, owner]) => owner.member === token.member).map(([path]) => path);
      if (paths.length > 0) releaseOf(token.member, paths);
    },
    followUp() {
      followUps.add(record.lines.length - 1);
      inject();
    },
    inject,
    claims: () => [...claimed].map(([path, owner]) => ({ path, member: owner.member })),
  };
}
