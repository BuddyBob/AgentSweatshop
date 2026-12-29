import { useMemo, useState, type KeyboardEvent } from 'react';
import type { RobotView, State, WorldEvent } from '../../server/events.ts';
import { useFollowTail } from './useFollowTail.ts';
import type { LiveSpeech, Send } from './useServer.ts';
import { clock, whyBroke } from './words.ts';

interface Line { id: string; robotId: string | null; at?: string; text: string; cutOff?: boolean; live?: boolean }

/** Utterances in the order they were begun, so a reply that was talked over stays above what interrupted it. */
function transcript(events: WorldEvent[], with_: string | null): Line[] {
  const lines = new Map<string, Line>();
  for (const e of events) {
    if ((e.type !== 'speech.started' && e.type !== 'speech.ended') || e.actor.kind === 'system') continue;
    if (e.type === 'speech.ended' && e.bossHears === false) continue;
    if (with_ && (e.actor.kind === 'robot' ? e.actor.id !== with_ : !e.to.includes(with_) && !e.to.includes('room'))) continue;
    const robotId = e.actor.kind === 'robot' ? e.actor.id : null;
    const at = lines.get(e.utteranceId)?.at ?? e.at;
    if (e.type === 'speech.ended') lines.set(e.utteranceId, { id: e.utteranceId, robotId, at, text: e.heardText, cutOff: e.cutOff });
    else if (!lines.has(e.utteranceId)) lines.set(e.utteranceId, { id: e.utteranceId, robotId, at, text: '', live: true });
  }
  return [...lines.values()];
}

function withLive(lines: Line[], speech: Record<string, LiveSpeech>, with_: string | null): Line[] {
  const known = new Set(lines.map((l) => l.id));
  const placed = lines.flatMap((l) => (!l.live ? [l] : speech[l.id] ? [{ ...l, text: speech[l.id]!.text }] : []));
  const rest = Object.entries(speech).filter(([id, s]) => !known.has(id) && (!with_ || s.robotId === with_))
    .map(([id, s]) => ({ id, robotId: s.robotId, text: s.text, live: true }));
  return [...placed, ...rest];
}

interface Props {
  /** Null speaks to the whole room. */
  robot: RobotView | null; state: State; events: WorldEvent[]; speech: Record<string, LiveSpeech>; connected: boolean; send: Send;
}
export function Conversation({ robot, state, events, speech, connected, send }: Props) {
  const [draft, setDraft] = useState('');
  const said = useMemo(() => transcript(events, robot?.id ?? null), [events, robot?.id]);
  const lines = useMemo(() => withLive(said, speech, robot?.id ?? null), [said, speech, robot?.id]);
  const { box, onScroll, behind, toEnd } = useFollowTail<HTMLDivElement>(lines);
  const broke = robot && whyBroke(robot, state);
  const name = (id: string) => state.robots.find((r) => r.id === id)?.name ?? id;

  const say = () => {
    const text = draft.trim();
    if (!text || !send({ t: 'say', to: robot?.id ?? 'room', text })) return;
    setDraft('');
    toEnd();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    say();
  };

  return (
    <section className="panel conversation" aria-labelledby="talk-title">
      <h2 id="talk-title">{robot ? robot.name : 'The whole room'}</h2>
      <div className="scroller">
        <div className="lines" ref={box} onScroll={onScroll} role="log" aria-label="Conversation" tabIndex={0}>
          {lines.length === 0 && <p className="muted">Nothing has been said yet.</p>}
          {lines.map((l) => (
            <article key={l.id} className={l.robotId ? 'line' : 'line boss'} aria-busy={l.live || undefined}>
              <p className="who">
                <strong>{l.robotId ? name(l.robotId) : 'You'}</strong>
                {l.at && <time dateTime={l.at}>{clock(l.at)}</time>}
                {l.live && <span>speaking</span>}
              </p>
              <p className="said">{l.text}</p>
              {l.cutOff && <p className="cut">Cut off here</p>}
            </article>
          ))}
        </div>
        {behind && <button type="button" className="latest" onClick={toEnd}>Go to latest</button>}
      </div>
      {broke && <p className="broke" role="status">{broke}</p>}
      {!broke && robot?.paused && <p className="broke" role="status">{robot.name} is paused.</p>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); say(); }}>
        <label htmlFor="say">{robot ? `Say to ${robot.name}` : 'Shout to everyone here'}</label>
        <textarea id="say" rows={2} autoFocus value={draft} aria-describedby="say-help"
          onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} />
        <button type="submit" className="primary" disabled={!connected || !draft.trim()}>Send</button>
        <p id="say-help" className="muted">Enter sends, Shift+Enter starts a new line. Speaking to {robot ? robot.name : 'them'} mid-task interrupts it.</p>
      </form>
    </section>
  );
}
