import { useState } from 'react';
import type { State } from '../../server/events.ts';
import { RobotPanel } from './RobotPanel.tsx';
import type { Send } from './useServer.ts';
import { activityWords, usd } from './words.ts';

export function Staff({ state, connected, send, first }: { state: State; connected: boolean; send: Send; first?: string }) {
  const [id, setId] = useState(first ?? state.robots[0]?.id);
  const robot = state.robots.find((r) => r.id === id);
  const n = state.robots.length;
  return (
    <>
      <p className="muted">Everyone has spent {usd(state.spentToday)} of today's {usd(state.caps.total)} limit. A robot only thinks when it has money.</p>
      <button type="button" disabled={!connected} onClick={() => state.robots.forEach((r) => send({ t: 'giveMoney', robotId: r.id, usd: 1 }))}>Give everyone $1 ({usd(n)} in all)</button>
      <ul className="staff">
        {state.robots.map((r) => (
          <li key={r.id}><button type="button" aria-pressed={r.id === id} onClick={() => setId(r.id)}>
            <strong>{r.name}</strong> <span>{usd(r.wallet)}</span><span className="muted">{activityWords(r.activity, r.detail)}</span>
          </button></li>
        ))}
      </ul>
      {robot && <RobotPanel key={robot.id} robot={robot} state={state} connected={connected} send={send} />}
    </>
  );
}
