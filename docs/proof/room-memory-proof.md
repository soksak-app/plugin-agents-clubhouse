# Clubhouse room memory proof

Run the checks with the rebuilt local application and clubhouse plugin installed. All requests to the application below use the `sok` CLI. Start with the room tab identifier as `<room-tab>`, the window name as `<window>`, and the project directory as `<project-root>`; obtain these from `sok describe --full` and `sok windows`. Keep the room tab open unless a row explicitly asks for closing it.

The commands `sok status <name> [window] [--surface <id>]` and `sok status <name> [window] --watch` print a status or its changes as JSON. `sok debug query` reads the official event logs. Stop each `--watch` command with Ctrl-C after the observation; the CLI sends an unwatch and exits. Do not call the JSON-RPC endpoint directly.

## C247 — tab state writes per turn

1. Check the room baseline and surface: `sok describe --full`.
2. Read the tab-state write calls from `sok debug query --channel all --event workbench.view.call --surface <room-tab>`. Count a `fields.command` equal to `tab.state.write` as an attempted write. The matching `workbench.view.reply` for the same `surface`, `generation`, and `id` must have `outcome: result` for a successful call. These calls are the service writing this room tab’s state. For a current interval, note the last call before the turn and count through the end of the turn.
3. Submit exactly one turn with `sok soksak-plugin-agents-clubhouse.message.send <window> --surface <room-tab> --text "<message>"`. Use text that reaches the intended single member and settles. Compare the number of successful `tab.state.write` calls during the turn with the number of actual room-state changes. Record the successful writes per turn; a member-row refresh without a cursor change must not cause a write.
4. To inspect persisted tab-state flushes separately, run `sok debug query --channel all --event workbench.tab.state.stored --text <room-tab>`. Verify that the matching event’s `fields.tab` equals `<room-tab>`; `fields.bytes` is the bytes written. This is a delayed store flush, not the count of `tab.state.write` calls, so do not use it as that count.

## C248 — memory status readings

1. Read the current status: `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>`.
2. Record `{lines, chars, total, checkpoints, sessions, reads, draws, built}`. `lines` and `chars` are the entries and text characters held in the in-memory page; `total` is the number of `room.jsonl` entries; `checkpoints` is the count of retained checkpoints; `sessions` is the number of sessions with stored positions; `reads`, `draws`, and `built` are cumulative since the current room page started.
3. Submit a single message with the room command `sok soksak-plugin-agents-clubhouse.message.send <window> --surface <room-tab> --text "<message>"` that triggers the chosen member and settles. Read memory again with `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>`. Record before/after values and deltas. Use `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab> --watch` during another one-turn message to record each status change; stop the watch with Ctrl-C.

## C249 — status builds per change

1. Read the starting `reads` value with `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>`.
2. Start `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab> --watch`.
3. Cause one identifiable change at a time: send a one-turn message with `sok soksak-plugin-agents-clubhouse.message.send <window> --surface <room-tab> --text "<message>"`, then let the turn complete. Record `reads` before and after the owner line, each member reply, and wait/session transitions shown in the status watch. Compare each delta with the number of semantic state changes. A single change should build the conversation status once, not once per row, resume button, or question consumer.
4. Note `draws` and `built` too, but judge status-build count from `reads` only. Stop the watch with Ctrl-C when finished.

## C250 — rows built per change

The `built` status measures rows newly built by the in-memory conversation view model, not DOM elements; compare it with changes to record, waits, and sessions. The keyed DOM rows reuse unchanged elements separately.

1. Read `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>` and note `built`.
2. Start the same memory watch. Send one owner message with `sok soksak-plugin-agents-clubhouse.message.send <window> --surface <room-tab> --text "<message>"` and wait for its reply. Record the `built` delta at the owner line and at the member reply. Observe a wait transition separately by recording `built` immediately before and after the corresponding watched status change. The delta is newly built conversation rows only; it should include rows whose content changed, not all existing rows redrawn.
3. For a long record, also record `lines`, `total`, and `draws` beside each `built` delta. `built` counts changed view-model rows, while `draws` counts view-model construction calls, so keep the two measures distinct. Stop the watch with Ctrl-C.

## C251 — session counts after a member restart

1. Record the room and member baseline: `sok status core.sessions <window>`, `sok status core.grid <window>`, and `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>`. Keep the member session IDs from `core.sessions` and the corresponding `owner`, `shownBy`, and `params` values; `core.sessions` does not expose a `root` field.
2. End one member CLI with that program’s own exit command (for Claude Code, run `/exit` in the member terminal tab). Do not use `agents.session.end`, which explicitly ends the owned session and does not measure a CLI exit. Then read `sok status core.sessions <window>` and `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>` again. Record `sessions` before/after and whether it falls after the room forgets the ended session.
3. Start the replacement member using the room UI; it opens a new session when that member next gets a turn, typically by an owner message that mentions them. Wait for `core.sessions` to list its new ID, then read memory again. The status `sessions` should rise by one for the new live session; the old ended-session positions must not remain. The current C252 status schema has no `indexes` field, so record `sessions`, not `indexes`.
4. Repeat for a second member restart if available. Record each `core.sessions`/memory pair and whether old session IDs disappear. Do not use sleeps to infer readiness; proceed on the status/event change.

## C252 — `room.jsonl` record file and paging

1. Read the first page from the room command: `sok soksak-plugin-agents-clubhouse.conversation.read <window> --surface <room-tab> --params '{"from":0,"count":300}'`. Record `total`, `from`, `next`, the number of `entries`, and the first/last `record` indices.
2. Grow the room past one page by sending enough owner turns for `total` to exceed 300. Re-run the first-page command and record the newest-page memory counters from `sok status soksak-plugin-agents-clubhouse.memory <window> --surface <room-tab>`: `lines`, `chars`, `total`, and `checkpoints`. The status page is at most 300 entries while `total` continues to increase; `room.jsonl` is the append-only backing record.
3. Read an older range with `sok soksak-plugin-agents-clubhouse.conversation.read <window> --surface <room-tab> --params '{"from":<older-index>,"count":100}'`. Record that the returned entries have the requested record indices and that the current page’s `lines` remains bounded. Use a range within `total`.
4. After a failed send or withdrawn last entry, repeat the range read around the affected index and record whether the withdrawn entry is omitted while `total` includes its record index. Do not infer file contents from tab-state size: the file is `room.jsonl`; tab state stores only record metadata and positions.

## C213 — presence and member session evidence

This is the remaining in-app part of C213. Start with the room tab and member session IDs already recorded above; run each status read through `sok` and retain the matching event output.

1. While the room is open and both members are summoned, run `sok status core.grid <window>` and `sok status core.sessions <window>`. Record the room tab in `core.grid` and each member session’s `session`, `plugin`, `owner`, `shownBy`, and `params`. `core.sessions` does not expose a `root` field; record the shown project with `sok status core.project <window>`.
2. Exit each member CLI from its own terminal tab using its normal exit command. Watch `sok status core.sessions <window> --watch` and read `sok debug query --channel all --event workbench.session.end`. Record whether each ended member session remains in `core.sessions` and the event’s `reason`; keep the room tab open. Do not call `agents.session.end`, because that explicitly ends the owned session instead of measuring CLI exit behavior.
3. Close the member tabs in a separate check while their CLIs are still running with `sok core.layout.close <window> --tab <member-tab-id>`. Read `sok status core.grid <window>` and `sok status core.sessions <window>` to verify that the room tab stays and that closing a shown tab did not itself end an agents-owned session. In another check, exit each member CLI from its own terminal tab using its normal exit command; watch `sok status core.sessions <window> --watch` and read `sok debug query --channel all --event workbench.session.end`. Record the event `reason` and confirm the room tab remains present after the member sessions end. Do not call `agents.session.end`, because that explicitly ends the owned session instead of measuring CLI exit behavior.
4. Record `sok status core.projects <window>`, switch to the other project using `sok core.project.activate <window> --id <other-project-id>`, then read `sok status core.sessions <window>`, `sok status core.projects <window>` and `sok describe --full`. Return with `sok core.project.activate <window> --id <room-project-id>`. Compare the saved room tab layout, the `core.sessions` entries for the earlier project, and reload evidence from `sok debug query --channel all --event host.view.reloaded --text <room-tab>`.
5. For restart recovery, use `sok debug query --channel all --event workbench.session.end` before and after the owner-controlled app restart, then read `sok status core.sessions <window>` and `sok status core.projects <window>`. Record each session end reason, especially `owner-closed` and `owner-absent`.
6. Finally close the room tab with `sok core.layout.close <window> --tab <room-tab>` and read `sok status core.grid <window>`, `sok status core.sessions <window>`, and `sok debug query --channel all --event workbench.session.end`. Record the room tab and member session outcomes.

## General proof record

For each measurement, keep the room tab and member session IDs, before/after JSON values from `sok status`, the exact commands used, and the relevant `sok debug query` output. Review captures of the running app yourself. A proof passes only if the relevant records contain no `error` or `warn` entries and the captured UI matches the status values. The five rows are in-app measurements; this file defines the procedure, not the measured results.
