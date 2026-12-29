import { useMemo } from 'react';
import type { RobotView, WorldEvent } from '../../server/events.ts';
import { useFollowTail } from './useFollowTail.ts';
import type { Monitor } from './useServer.ts';

const IDLE = ['still', 'paused', 'out_of_money'];

export function lastTool(events: WorldEvent[], robot: RobotView): string | null {
  const start = events.findLast((e) => e.type === 'tool.started' && e.actor.kind === 'robot' && e.actor.id === robot.id);
  if (start?.type !== 'tool.started') return null;
  const end = events.findLast((e) => e.type === 'tool.ended' && e.callId === start.callId);
  const how = end?.type === 'tool.ended' ? (end.ok ? 'Finished' : 'Failed') : IDLE.includes(robot.activity) ? 'Last' : 'Running';
  return `${how}: ${start.summary || start.tool}`;
}

export function MonitorScreen({ robot, monitor, events }: { robot: RobotView; monitor?: Monitor; events: WorldEvent[] }) {
  const last = useMemo(() => lastTool(events, robot), [events, robot]);
  const text = monitor?.text ?? '';
  const { box, onScroll, behind, toEnd } = useFollowTail<HTMLPreElement>(text);
  return (
    <section className="panel monitor" aria-labelledby="monitor-title">
      <h2 id="monitor-title">{robot.name}'s monitor</h2>
      <div className={monitor?.live ? 'screen on' : 'screen'}>
        <p className="screen-title">{(monitor?.live ? monitor.title : last) ?? 'Nothing on screen'}</p>
        <div className="scroller">
          <pre ref={box} onScroll={onScroll} tabIndex={0} aria-label="Screen contents">{text}</pre>
          {behind && <button type="button" className="latest" onClick={toEnd}>Go to latest</button>}
        </div>
      </div>
    </section>
  );
}
