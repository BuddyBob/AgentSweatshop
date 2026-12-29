import type { Activity, Actor, RobotView, State, TaskStatus, WorldEvent } from '../../server/events.ts';

export function usd(n: number): string {
  const size = Math.abs(n);
  return `${n < 0 ? '-' : ''}$${size.toFixed(size >= 0.1 || size < 0.00005 ? 2 : 4)}`;
}

export function clock(at: string, seconds = false): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }) });
  return d.toDateString() === new Date().toDateString()
    ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

export function fileSize(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
}

const ACTIVITY: Record<Activity, string> = {
  typing: 'Typing', running_code: 'Running code', searching: 'Searching the web', reading: 'Reading',
  thinking: 'Thinking', speaking: 'Speaking', walking: 'Walking', still: 'Still', paused: 'Paused', out_of_money: 'Out of money',
};
export const activityWords = (activity: Activity, detail?: string) =>
  detail ? `${ACTIVITY[activity]}: ${detail}` : ACTIVITY[activity];

export const TASK: Record<TaskStatus, string> = {
  active: 'In progress', paused: 'Paused', blocked: 'Blocked', done: 'Done', dropped: 'Dropped',
};

/** Why the robot can't think, or null if it has money it may use. Mirrors the server's own limits. */
export function whyBroke(r: RobotView, s: State): string | null {
  if (r.canSpend > 0 && r.activity !== 'out_of_money') return null;
  if (s.caps.total - s.spentToday < 0.05) return `Today's ${usd(s.caps.total)} limit for everyone is used up. ${r.name} can't think or reply until tomorrow.`;
  if (s.caps.robot - r.spentToday < 0.05) return `${r.name}'s ${usd(s.caps.robot)} limit for today is used up. ${r.name} can't think or reply until tomorrow.`;
  return r.wallet > 0
    ? `${r.name} has too little money left to think or reply. Give ${r.name} some to continue.`
    : `${r.name} has no money, so can't think or reply until you give some.`;
}

function span(ms: number): string {
  const m = Math.round(ms / 60_000);
  const n = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (m < 1) return 'less than a minute';
  if (m < 60) return n(m, 'minute');
  const h = Math.round(m / 60);
  return h < 48 ? n(h, 'hour') : n(Math.round(h / 24), 'day');
}

/** What each event refers back to, by id. */
export function subjects(events: WorldEvent[]): Map<string, string> {
  const by = new Map<string, string>();
  for (const e of events) {
    if (e.type === 'tool.started') by.set(e.callId, e.summary || e.tool);
    else if (e.type === 'task.opened') by.set(e.taskId, e.title);
    else if (e.type === 'desk.submitted') by.set(e.itemId, e.title);
  }
  return by;
}

export function eventWords(e: WorldEvent, robots: RobotView[], about: Map<string, string>): string {
  const name = (id: string) => robots.find((r) => r.id === id)?.name ?? id;
  const names = (to: string[]) => to.map((id) => (id === 'boss' ? 'you' : id === 'room' ? 'everyone' : name(id))).join(', ');
  const actor = (a: Actor) => (a.kind === 'boss' ? 'You' : a.kind === 'robot' ? name(a.id) : 'The program');
  const who = actor(e.actor);
  const to = 'to' in e && e.to.length ? ` to ${names(e.to)}` : '';
  switch (e.type) {
    case 'speech.started': return `${who} started speaking${to}`;
    case 'speech.ended': return `${who} said${to}: ${e.heardText}${e.cutOff ? ' (cut off)' : ''}`;
    case 'message.sent': return `${who} sent a note${to}: ${e.text}`;
    case 'activity.changed': return `${who}: ${activityWords(e.activity, e.detail)}`;
    case 'task.opened': return `${who} opened a task: ${e.title}`;
    case 'task.changed':
      return `${who} marked a task as ${TASK[e.status].toLowerCase()}: ${about.get(e.taskId) ?? 'an earlier one'}${e.note ? `. Note: ${e.note}` : ''}`;
    case 'tool.started': return `${who} started ${e.tool}: ${e.summary}`;
    case 'tool.ended': return `${who} ${e.ok ? 'finished' : 'failed at'}: ${about.get(e.callId) ?? 'a tool'}`;
    case 'note.private': return `${who}: ${e.text}`;
    case 'desk.submitted':
      return `${who} put "${e.title}" on your desk (${e.files.join(', ') || 'no files'})${e.note ? `. Note: ${e.note}` : ''}`;
    case 'desk.reviewed':
      return `${who} ${e.verdict === 'approved' ? 'approved' : 'sent back'} ${about.has(e.itemId) ? `"${about.get(e.itemId)}"` : 'some earlier work'}${e.notes ? `. Notes: ${e.notes}` : ''}`;
    case 'staff.paused': return `${who} paused ${name(e.robotId)}`;
    case 'staff.resumed': return `${who} resumed ${name(e.robotId)}`;
    case 'staff.stopped': return `${who} stopped ${name(e.robotId)}`;
    case 'model.changed': return `${who} changed ${name(e.robotId)}'s model to ${e.model}`;
    case 'money.given': return `${who} gave ${name(e.robotId)} ${usd(e.usd)}`;
    case 'limit.reached': return `${name(e.robotId)} can't spend: ${e.reason}`;
    case 'problem': return `Problem${e.robotId ? ` with ${name(e.robotId)}` : ''}: ${e.text}`;
    case 'program.opened':
      return e.closedForMs === null ? 'The program opened for the first time' : `The program opened after being closed for ${span(e.closedForMs)}`;
    case 'program.closed': return 'The program closed';
    default: return (e as WorldEvent).type;
  }
}
