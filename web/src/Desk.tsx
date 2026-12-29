import { useState } from 'react';
import type { DeskItem, RobotView } from '../../server/events.ts';
import { fileUrl, type OpenFile } from './FileViewer.tsx';
import type { Send } from './useServer.ts';
import { clock } from './words.ts';

const STATUS = { waiting: 'Waiting for you', approved: 'Approved', returned: 'Sent back' };

interface Props { items: DeskItem[]; robots: RobotView[]; connected: boolean; send: Send; open: (f: OpenFile) => void }
export function Desk({ items, robots, connected, send, open }: Props) {
  const newest = items.toSorted((a, b) => b.at.localeCompare(a.at));
  const waiting = newest.filter((i) => i.status === 'waiting');
  const sorted = [...waiting, ...newest.filter((i) => i.status !== 'waiting')];
  const name = (id: string) => robots.find((r) => r.id === id)?.name ?? id;
  return (
    <section className="panel" aria-labelledby="desk-title">
      <h2 id="desk-title">My desk{waiting.length > 0 && <span className="muted"> {waiting.length} waiting</span>}</h2>
      {sorted.length === 0 && <p className="muted">Nothing on your desk.</p>}
      {sorted.map((i) => <Item key={i.id} item={i} from={name(i.robotId)} connected={connected} send={send} open={open} />)}
    </section>
  );
}

function Item({ item, from, connected, send, open }: { item: DeskItem; from: string } & Pick<Props, 'connected' | 'send' | 'open'>) {
  const [notes, setNotes] = useState<string | null>(null);
  const text = notes?.trim() ?? '';
  const sendBack = () => {
    if (text && send({ t: 'review', itemId: item.id, verdict: 'returned', notes: text })) setNotes(null);
  };
  return (
    <details className={`item ${item.status}`}>
      <summary>
        <span className="item-title">{item.title}</span>
        <span className="muted">{STATUS[item.status]}. From {from}, {clock(item.at)}</span>
      </summary>
      <div className="item-body">
        {item.note && <p className="note">{item.note}</p>}
        {item.files.length === 0 && <p className="muted">No files.</p>}
        <ul className="files">
          {item.files.map((path) => (
            <li key={path}><button type="button" className="file" onClick={() => open({ path, url: fileUrl(`desk/${encodeURIComponent(item.id)}`, path) })}>{path}</button></li>
          ))}
        </ul>
        {item.notes && <p className="note"><span className="muted">Your notes: </span>{item.notes}</p>}
        {item.status === 'waiting' && notes === null && (
          <div className="row">
            <button type="button" className="primary" disabled={!connected} onClick={() => send({ t: 'review', itemId: item.id, verdict: 'approved' })}>Approve</button>
            <button type="button" onClick={() => setNotes('')}>Send back with notes</button>
          </div>
        )}
        {item.status === 'waiting' && notes !== null && (
          <form onSubmit={(e) => { e.preventDefault(); sendBack(); }}>
            <label className="field">
              What needs to change (required)
              <textarea rows={3} autoFocus value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <div className="row">
              <button type="submit" className="primary" disabled={!connected || !text}>Send back</button>
              <button type="button" onClick={() => setNotes(null)}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
