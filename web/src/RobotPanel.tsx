import { useState, type FormEvent } from 'react';
import type { RobotView, State } from '../../server/events.ts';
import type { Send } from './useServer.ts';
import { activityWords, usd } from './words.ts';

export function RobotPanel({ robot, state, connected, send }: { robot: RobotView; state: State; connected: boolean; send: Send }) {
  const [amount, setAmount] = useState('');
  const custom = Number(amount);
  const valid = amount.trim() !== '' && Number.isFinite(custom) && custom > 0;
  const give = (n: number) => send({ t: 'giveMoney', robotId: robot.id, usd: n });
  const giveCustom = (e: FormEvent) => {
    e.preventDefault();
    if (valid && give(custom)) setAmount('');
  };
  const models = state.models.includes(robot.model) ? state.models : [robot.model, ...state.models];

  return (
    <section className="panel robot" aria-labelledby="robot-name">
      <h2 id="robot-name">{robot.name}</h2>
      <p className="job">{robot.job}</p>
      <p className="activity" role="status">{activityWords(robot.activity, robot.detail)}</p>

      <div className="row">
        <button type="button" disabled={!connected} onClick={() => send({ t: 'stop', robotId: robot.id })}>Stop current task</button>
        <button type="button" disabled={!connected} onClick={() => send({ t: robot.paused ? 'resume' : 'pause', robotId: robot.id })}>
          {robot.paused ? 'Resume' : 'Pause'}
        </button>
      </div>

      <label className="field">
        Model
        <select value={robot.model} disabled={!connected} onChange={(e) => send({ t: 'setModel', robotId: robot.id, model: e.target.value })}>
          {models.map((m) => <option key={m}>{m}</option>)}
        </select>
      </label>

      <h3>Money</h3>
      <dl className="money">
        <dt>In wallet</dt><dd className={robot.wallet <= 0 ? 'none' : undefined}>{usd(robot.wallet)}</dd>
        <dt>Spent today</dt><dd>{usd(robot.spentToday)}</dd>
        <dt>Daily limit</dt><dd>{usd(state.caps.robot)}</dd>
      </dl>
      <div className="row">
        <button type="button" disabled={!connected} onClick={() => give(1)}>Give $1</button>
        <button type="button" disabled={!connected} onClick={() => give(5)}>Give $5</button>
      </div>
      <form className="give" onSubmit={giveCustom}>
        <label className="field">
          Other amount ($)
          <input type="number" min="0" step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <button type="submit" disabled={!connected || !valid}>Give</button>
      </form>
    </section>
  );
}
