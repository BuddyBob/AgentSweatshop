import { useEffect, useMemo, useRef } from 'react';
import type { RobotView, WorldEvent } from '../../server/events.ts';
import { useFollowTail } from './useFollowTail.ts';
import { clock, eventWords, subjects } from './words.ts';

export function Log({ events, robots, close }: { events: WorldEvent[]; robots: RobotView[]; close: () => void }) {
  const about = useMemo(() => subjects(events), [events]);
  const { box, onScroll, behind, toEnd } = useFollowTail<HTMLOListElement>(events);
  const closer = useRef<HTMLButtonElement>(null);
  useEffect(() => { closer.current?.focus(); }, []);
  return (
    <aside className="log" aria-labelledby="log-title" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <div className="title-row">
        <h2 id="log-title">Log</h2>
        <button type="button" ref={closer} onClick={close}>Close</button>
      </div>
      {events.length === 0 && <p className="muted">Nothing has happened yet.</p>}
      <div className="scroller">
        <ol ref={box} onScroll={onScroll} tabIndex={0} aria-label="Everything that happened">
          {events.map((e) => (
            <li key={e.seq} className={e.type === 'problem' || e.type === 'limit.reached' ? 'bad' : e.type === 'note.private' ? 'private' : undefined}>
              <time dateTime={e.at}>{clock(e.at, true)}</time>
              <p>
                {e.type === 'note.private' && <span className="tag">Private note, not said aloud</span>}
                {eventWords(e, robots, about)}
              </p>
            </li>
          ))}
        </ol>
        {behind && <button type="button" className="latest" onClick={toEnd}>Go to latest</button>}
      </div>
    </aside>
  );
}
