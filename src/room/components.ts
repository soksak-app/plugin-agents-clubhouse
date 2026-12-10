// The components of the room view (C205, docs/spec/room.md#header and #conversation-view). The view draws with the component kit of core
// (`@soksak/plugin-api/ui`: Badge, Chip, Button, Section and its stylesheet on the theme tokens of the view); the two parts that the kit
// has not, a Bubble of the conversation and a MemberRow of the member section of the room card (C230, src/members.ts), are the components of this module, drawn from kit parts and
// the rules of ROOM_CSS on the same theme tokens. Their shapes follow the room design v19 (artifact JgfNgdFVvFsUfem1dG6cr3, board
// `Room — 컴포넌트`).
import type { Kit } from "@soksak/plugin-api/ui";

// The rules of the room view and of its two components. Every color is a theme token of core.
export const ROOM_CSS = `
.ch-room{flex:1;min-height:0;display:flex}
.ch-talk{flex:1;min-width:0;display:flex;flex-direction:column;container:room/inline-size}
.ch-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;row-gap:6px;padding:8px 12px;border-bottom:1px solid var(--rule);flex:0 0 auto;min-width:0}
.ch-head-end{margin-left:auto;display:flex;align-items:center;gap:6px;flex:0 0 auto}
.ch-head-end>[hidden]{display:none}
.ch-group-box{position:relative;display:flex;align-items:center;flex:1 1 48px;min-width:48px;max-width:max-content;margin-left:-6px}
.ch-group-name{font-weight:600;font-size:13px;color:var(--fg);border:1px solid transparent;border-radius:6px;padding:2px 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}
.ch-group-box:hover .ch-group-name,.ch-group-box:focus-within .ch-group-name{border-color:var(--rule)}
.ch-group{appearance:none;position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;font:inherit;cursor:pointer}
.ch-sum{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:0 0 auto}
.ch-sum:empty{display:none}
@container room (max-width:360px){
.ch-head-end{order:2}
.ch-sum{order:3;flex:1 0 100%}
}
.ch-lines{background:var(--bg1)}
.ch-status{padding:4px 12px 0;font-size:11px;color:var(--muted);flex:0 0 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ch-status[hidden]{display:none}
.ch-composer{border-top:1px solid var(--rule);padding:8px 10px;display:flex;gap:6px;align-items:flex-end;flex:0 0 auto;position:relative}
.ch-field{position:relative;display:grid;flex:1;min-width:0}
.ch-field>*{grid-area:1/1}
.ch-field textarea{align-self:stretch;min-width:0;resize:none}
.ch-field textarea::placeholder{color:transparent}
.ch-field>.ch-hint{pointer-events:none;border-color:transparent;background:transparent;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere;overflow:visible;height:auto}
.ch-field textarea:not(:placeholder-shown)+.ch-hint{visibility:hidden}
.ch-field textarea:disabled+.ch-hint{opacity:var(--set-input-disabled-opacity)}
.ch-bub{max-width:80%;display:flex;flex-direction:column;align-self:flex-start;min-width:0}
.ch-bub.me{align-self:flex-end;align-items:flex-end}
.ch-who{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--muted);margin-bottom:3px;padding:0 2px}
.ch-who b{color:var(--fg);font-weight:600}
.ch-body{background:var(--bg);border:1px solid var(--rule);border-radius:12px 12px 12px 4px;padding:8px 11px;line-height:1.5;white-space:pre-wrap;word-break:break-word;color:var(--fg)}
.ch-bub.me .ch-body{background:var(--rail);color:var(--acc-fg);border-color:var(--rail);border-radius:12px 12px 4px 12px}
.ch-at{color:var(--rail);font-weight:600}
.ch-bub.me .ch-at{color:inherit}
.ch-part+.ch-part{margin-top:6px}
.ch-meta{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px;font-size:10.5px;color:var(--muted);font-variant-numeric:tabular-nums;padding:0 2px}
.ch-bub.me .ch-meta{justify-content:flex-end}
.ch-note{font-size:11px;color:var(--muted);padding:2px 2px 0}
.ch-mrow{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--fg);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.ch-mrow:hover:not(:disabled){background:var(--bg4)}
.ch-mrow:focus-visible{outline:2px solid var(--rail);outline-offset:-2px}
.ch-mrow:disabled{cursor:default;color:var(--fg3)}
.ch-mrow .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ch-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;display:inline-block}
.ch-dot[data-state="work"]{background:var(--rail)}
.ch-dot[data-state="wait"]{background:var(--warn)}
.ch-dot[data-state="idle"]{background:var(--edge)}
.ch-dot[data-state="none"]{box-shadow:inset 0 0 0 1px var(--muted)}
`;

// The state of a member row: work while the room waits for its answer, wait while its program asks a question, idle while its session is
// open, none without an open session.
export type RowState = "work" | "wait" | "idle" | "none";

export interface BubbleProps {
  // The owner bubble stands on the right in the accent color, a member bubble on the left.
  side: "owner" | "member";
  // The sender, outside the bubble.
  name: string;
  // The parts of the head after the name: a role such as the leader, and nodes such as a Badge.
  role?: string | null;
  extras?: Node[];
  // The body: one paragraph per part, each a text whose @mentions of `mentions` are marked.
  parts: string[];
  mentions: readonly string[];
  // The texts of the meta line under the bubble, such as the time, and the names of the members that received the line.
  meta: string[];
  // Nodes of the meta line after its texts and Chips, such as the warn Badge `답 기다림` (C241).
  metaExtras?: Node[];
  received: string[];
  receivedLabel: string;
  // Small lines under the bubble, such as a claim.
  notes?: string[];
  // The progress of a report, drawn as the kit Progress at the end of the body (C243); null or left out draws no bar.
  progress?: { done: number; total: number; label: string } | null;
}

// The kit part Progress of core F1985 (decision D8), which the pinned plugin API before it does not declare: a core without it draws no bar.
type ProgressPart = (options: { value: number | null; max?: number; label: string }) => HTMLElement;

export interface MemberRowProps {
  id: string;
  name: string;
  state: RowState;
  badge: { text: string; tone: "ok" | "warn" | "err" | "acc" | "neutral"; title?: string | null } | null;
  // Whether a tab shows the session of the member, which the press of the row makes active.
  shown: boolean;
  title: string;
}

export interface RoomComponents {
  Bubble(props: BubbleProps): HTMLElement;
  MemberRow(props: MemberRowProps): HTMLButtonElement;
}

// The nodes of a text whose words `@<name>` name one of `names`: each such word is a span `ch-at`, the rest plain text. A longer name
// wins over a shorter one that starts it.
export function mentionNodes(doc: Document, text: string, names: readonly string[]): Node[] {
  const sorted = [...new Set(names)].filter((name) => name !== "").sort((a, b) => b.length - a.length);
  const nodes: Node[] = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    const before = at === 0 ? "" : text[at - 1]!;
    if (text[at] === "@" && !/[\p{L}\p{N}_.-]/u.test(before)) {
      const name = sorted.find((one) => text.startsWith(one, at + 1) && !/[\p{L}\p{N}_-]/u.test(text[at + 1 + one.length] ?? ""));
      if (name !== undefined) {
        if (plain !== "") nodes.push(doc.createTextNode(plain));
        plain = "";
        const span = doc.createElement("span");
        span.className = "ch-at";
        span.textContent = `@${name}`;
        nodes.push(span);
        at += 1 + name.length;
        continue;
      }
    }
    plain += text[at];
    at += 1;
  }
  if (plain !== "") nodes.push(doc.createTextNode(plain));
  return nodes;
}

export function createRoomComponents(doc: Document, kit: Kit, bindRow: (row: HTMLButtonElement, member: string) => void): RoomComponents {
  const part = (tag: string, cls: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** Bubble: the sender outside, the body inside, and the meta line of the time and the received Chips under it. */
  function Bubble({ side, name, role = null, extras = [], parts, mentions, meta, metaExtras = [], received, receivedLabel, notes = [], progress = null }: BubbleProps): HTMLElement {
    const box = part("div", side === "owner" ? "ch-bub me" : "ch-bub");
    const who = part("div", "ch-who");
    who.append(part("b", "", name));
    if (role !== null && role !== "") who.append(doc.createTextNode(`· ${role}`));
    who.append(...extras);
    const body = part("div", "ch-body");
    for (const text of parts) {
      const block = part("div", "ch-part");
      block.append(...mentionNodes(doc, text, mentions));
      body.append(block);
    }
    // The bar of the report under its text, `.bub .bar` of the board `Room — 탭으로` (C243).
    const Progress = (kit as Kit & { Progress?: ProgressPart }).Progress;
    if (progress !== null && progress.total > 0 && typeof Progress === "function") {
      body.append(Progress({ value: Math.min(progress.done, progress.total), max: progress.total, label: progress.label }));
    }
    const line = part("div", "ch-meta");
    // The texts are one span joined with a dot, `14:09 · 이전 보고 14:05` as the design writes it (C204).
    if (meta.length > 0) line.append(part("span", "", meta.join(" · ")));
    // The first Chip names the mark, `읽음 · <name>`, and each further Chip one more member.
    for (const [index, member] of received.entries()) line.append(kit.Chip({ text: index === 0 ? `${receivedLabel} · ${member}` : member }));
    line.append(...metaExtras);
    box.append(who, body);
    if (line.childNodes.length > 0) box.append(line);
    for (const note of notes) box.append(part("div", "ch-note", note));
    return box;
  }

  /** MemberRow: a dot of the state, the name and a Badge; its press shows the terminal of the member, and it is disabled while no tab shows it. */
  function MemberRow({ id, name, state, badge, shown, title }: MemberRowProps): HTMLButtonElement {
    const row = part("button", "ch-mrow") as HTMLButtonElement;
    row.type = "button";
    row.dataset.id = id;
    row.dataset.state = state;
    row.title = title;
    const dot = part("span", "ch-dot");
    dot.dataset.state = state;
    row.append(dot, part("span", "n", name));
    if (badge !== null) row.append(kit.Badge({ text: badge.text, tone: badge.tone, title: badge.title ?? null }));
    row.disabled = !shown;
    bindRow(row, id);
    return row;
  }

  return { Bubble, MemberRow };
}
