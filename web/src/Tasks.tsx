import type { Task } from '../../server/events.ts';
import { TASK } from './words.ts';

export function Tasks({ tasks }: { tasks: Task[] }) {
  const open = tasks.filter((t) => t.status !== 'done' && t.status !== 'dropped');
  return (
    <section className="panel" aria-labelledby="tasks-title">
      <h2 id="tasks-title">Open tasks</h2>
      {open.length === 0 && <p className="muted">None.</p>}
      <ul className="tasks">
        {open.map((t) => (
          <li key={t.id}>
            {t.title}
            <span className="muted">{TASK[t.status]}{t.note && `: ${t.note}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
