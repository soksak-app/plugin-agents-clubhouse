// The text of the page elements in English and Korean, read with t(key, lang) and tp(key, lang, vars). Error texts and the lines that
// the room submits to members are not in this file.

const strings = {
  placeholder: {
    en: "Message… (Enter to send, @name to mention, @all for everyone)",
    ko: "메시지… (Enter 전송, @이름 지목, @all 모두)",
  },
  sendBtn: {
    en: "Send",
    ko: "전송",
  },
  stopBtn: {
    en: "Stop the conversation",
    ko: "대화 멈추기",
  },
  busy: {
    en: "Working…",
    ko: "작업 중…",
  },
  pending: {
    en: "Responding…",
    ko: "응답 중…",
  },
  waitingFor: {
    en: "waiting for {name}: {step}, program {program}",
    ko: "{name} 기다리는 중: {step} · 프로그램 {program}",
  },
  // The steps and the program states of a waiting line (C233); the English words are those of the conversation status.
  waitProtocol: { en: "protocol", ko: "방 규칙 확인" },
  waitTurn: { en: "turn", ko: "차례 시작" },
  waitAnswer: { en: "answer", ko: "답" },
  waitIdleNoAnswer: { en: "idle without answer", ko: "답 없이 멈춤" },
  programIdle: { en: "idle", ko: "쉼" },
  programWorking: { en: "working", ko: "작업 중" },
  programBlocked: { en: "blocked", ko: "질문 중" },
  programEnded: { en: "ended", ko: "끝남" },
  programUnknown: { en: "null", ko: "상태 모름" },
  // The lines that the room appends to its record, drawn in the language of the page (C233); the English text is the record text.
  systemSettled: { en: "the conversation settled", ko: "대화가 마무리되었습니다" },
  systemStopped: { en: "the conversation ended: the owner stopped it", ko: "방장이 대화를 멈췄습니다" },
  systemWaitsOwner: { en: "the conversation waits for the owner to answer {names}", ko: "대화가 방장의 답을 기다립니다: {names}" },
  systemResumed: { en: "the owner resumed the conversation: go on from where it stopped", ko: "방장이 대화를 다시 시작했습니다" },
  resumeBtn: { en: "Resume", ko: "다시 시작" },
  systemRelayFailed: { en: "the relay failed: {error}", ko: "전달하지 못했습니다: {error}" },
  systemNewSession: {
    en: "@{name} starts a new session: its folder {cwd} left the repository {root}, and its worktree {worktree} stays",
    ko: "@{name} 새 세션을 시작합니다: 폴더 {cwd}가 저장소 {root}를 벗어났고, worktree {worktree}는 그대로 둡니다",
  },
  systemNoWorktree: { en: "@{name} works in {cwd} without a worktree", ko: "@{name}는 worktree 없이 {cwd}에서 일합니다" },
  systemMemoryIndex: {
    en: "the memory index {index} has {lines} lines, over {limit}; move pages into topic folders",
    ko: "메모리 색인 {index}가 {lines}줄로 {limit}줄을 넘습니다. 페이지를 주제 폴더로 옮기세요",
  },
  // The head of the member section (C234): the name, and the count of the members of the followed room.
  membersTitle: { en: "Members", ko: "멤버" },
  membersCount: { en: "Members {count}", ko: "멤버 {count}" },
  noteClaim: { en: "claim", ko: "맡음" },
  noteRelease: { en: "release", ko: "놓음" },
  questionAsks: {
    en: "The program of {name} asks a question and waits for its answer:",
    ko: "{name}의 프로그램이 질문하고 답을 기다립니다:",
  },
  questionAnswer: {
    en: "Answer in the {name} tab",
    ko: "{name} 탭에서 답하기",
  },
  transportUnavailable: {
    en: "No group with members is assigned to the room.",
    ko: "멤버가 있는 그룹이 방에 지정되지 않았습니다.",
  },
  transportDefinitions: {
    en: "The agents definitions could not be read: {error}",
    ko: "에이전트 정의를 읽지 못했습니다: {error}",
  },
  groupChoose: {
    en: "Choose a group",
    ko: "그룹 선택",
  },
  groupNone: {
    en: "The project has no group. Add a group in the agents sidebar.",
    ko: "그룹이 없습니다. 에이전트 사이드바에서 그룹을 추가하세요.",
  },
  linesEmpty: {
    en: "No messages yet. Write below to start the conversation.",
    ko: "아직 대화가 없습니다. 아래에 메시지를 쓰면 대화가 시작됩니다.",
  },
  membersNone: {
    en: "No members",
    ko: "멤버 없음",
  },
  stateWorking: {
    en: "working",
    ko: "작업",
  },
  stateAsks: {
    en: "needs you",
    ko: "확인 필요",
  },
  stateProblem: {
    en: "failed",
    ko: "실패",
  },
  stateDone: {
    en: "done",
    ko: "끝",
  },
  leader: {
    en: "leader",
    ko: "리더",
  },
  summaryWorking: {
    en: "{count} working",
    ko: "{count}명 작업",
  },
  summaryAsks: {
    en: "{count} need you",
    ko: "{count}명 확인 필요",
  },
  ownerName: {
    en: "owner",
    ko: "방장",
  },
  reportLabel: {
    en: "progress report",
    ko: "진행 보고",
  },
  previousReport: {
    en: "previous report {time}",
    ko: "이전 보고 {time}",
  },
  awaitsOwner: {
    en: "awaits your answer",
    ko: "답 기다림",
  },
  reportProgress: {
    en: "progress {done} of {total}",
    ko: "진행 {done}/{total}",
  },
  readLabel: {
    en: "read",
    ko: "읽음",
  },
  stateIdle: {
    en: "idle",
    ko: "대기",
  },
  stateNone: {
    en: "no session",
    ko: "세션 없음",
  },
  transportReady: {
    en: "Connected: a message goes to the members it mentions and to the leader.",
    ko: "연결됨: 메시지는 멘션한 멤버와 리더에게 갑니다.",
  },
  unseen: {
    en: "{count} new ↓",
    ko: "새 대화 {count}개 ↓",
  },
  receivedBy: {
    en: "received by {members}",
    ko: "{members} 받음",
  },
  notIsolated: {
    en: "Not isolated from personal settings: {members}.",
    ko: "개인 설정에서 격리되지 않음: {members}.",
  },
} as const;

export type I18nKey = keyof typeof strings;

/** 순수 번역 함수 — lang 없으면 en 폴백. */
export function t(key: I18nKey, lang: string): string {
  const e = strings[key];
  return (e as Record<string, string>)[lang] ?? e.en;
}

/** 플레이스홀더({key}) 치환 포함 번역 함수. */
export function tp(key: I18nKey, lang: string, vars: Record<string, string>): string {
  let s = t(key, lang);
  // A function replacement keeps a `$` of the value, such as one of a path or of an error text, as it is.
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, () => v);
  return s;
}
