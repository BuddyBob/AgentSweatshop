// The event log is the single source of truth. Types only: shared with the web page.
import type { Walk } from './body.ts';
export type Actor = { kind: 'boss' } | { kind: 'robot'; id: string } | { kind: 'system' };

export type Activity =
  | 'typing' | 'running_code' | 'searching' | 'reading' | 'thinking'
  | 'speaking' | 'walking' | 'still' | 'paused' | 'out_of_money';

export type TaskStatus = 'active' | 'paused' | 'blocked' | 'done' | 'dropped';

export type EventBody =
  | { type: 'speech.started'; utteranceId: string; to: string[] }
  | { type: 'speech.ended'; utteranceId: string; to: string[]; heardText: string; cutOff?: boolean; /** False when robots spoke out of the boss's hearing. */ bossHears?: boolean }
  | { type: 'message.sent'; to: string[]; text: string }
  | { type: 'activity.changed'; activity: Activity; detail?: string }
  | { type: 'task.opened'; taskId: string; title: string }
  | { type: 'task.changed'; taskId: string; status: TaskStatus; note?: string }
  | { type: 'tool.started'; callId: string; tool: string; summary: string }
  | { type: 'tool.ended'; callId: string; ok: boolean }
  | { type: 'note.private'; text: string }
  | { type: 'desk.submitted'; itemId: string; title: string; note?: string; files: string[] }
  | { type: 'desk.reviewed'; itemId: string; verdict: 'approved' | 'returned'; notes?: string }
  | { type: 'staff.paused' | 'staff.resumed' | 'staff.stopped'; robotId: string }
  | { type: 'model.changed'; robotId: string; model: string }
  | { type: 'money.given'; robotId: string; usd: number }
  | { type: 'limit.reached'; robotId: string; reason: string }
  | { type: 'problem'; robotId?: string; text: string }
  | { type: 'program.opened'; closedForMs: number | null }
  | { type: 'program.closed' };

export type WorldEvent = { seq: number; at: string; actor: Actor } & EventBody;

export interface RobotView {
  id: string; name: string; job: string; model: string; paused: boolean;
  activity: Activity; detail?: string;
  /** Position in the building; `walk` when on the way somewhere. */
  x: number; z: number; h: number; walk: Walk | null; desk: number;
  wallet: number; spentToday: number; canSpend: number;
}
export interface DeskItem {
  id: string; robotId: string; title: string; note: string | null; files: string[];
  status: 'waiting' | 'approved' | 'returned'; notes: string | null; at: string;
}
export interface Task { id: string; robotId: string; title: string; status: TaskStatus; note: string | null }
export interface State {
  robots: RobotView[]; desk: DeskItem[]; tasks: Task[];
  /** Recent history in the first state a page gets; empty in later ones. */
  events: WorldEvent[];
  models: string[]; stopped: boolean; caps: { robot: number; total: number }; spentToday: number;
  boss: { x: number; z: number };
}

/** Server to page. `live.*` messages are momentary and not stored. */
export type ToPage =
  | { t: 'state'; state: State }
  | { t: 'event'; event: WorldEvent }
  | { t: 'live.speech'; robotId: string; utteranceId: string; text: string }
  | { t: 'live.monitor'; robotId: string; title: string; text: string }
  | { t: 'error'; text: string };

export type FromPage =
  /** `to` is a robot, or 'room' for a shout everyone in the building hears. */
  | { t: 'say'; to: string; text: string }
  | { t: 'at'; x: number; z: number }
  | { t: 'stop' | 'pause' | 'resume'; robotId: string }
  | { t: 'stopAll' } | { t: 'startAll' }
  | { t: 'setModel'; robotId: string; model: string }
  | { t: 'giveMoney'; robotId: string; usd: number }
  | { t: 'review'; itemId: string; verdict: 'approved' | 'returned'; notes?: string };
