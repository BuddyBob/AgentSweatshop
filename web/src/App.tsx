import { useMemo, useState } from 'react';
import type { WorldEvent } from '../../server/events.ts';
import { Conversation } from './Conversation.tsx';
import { Desk } from './Desk.tsx';
import { FileViewer, type OpenFile } from './FileViewer.tsx';
import { Log } from './Log.tsx';
import { MonitorScreen } from './MonitorScreen.tsx';
import { ProjectFiles } from './ProjectFiles.tsx';
import { RobotPanel } from './RobotPanel.tsx';
import { Tasks } from './Tasks.tsx';
import { useServer, type Notice } from './useServer.ts';
import { usd } from './words.ts';

const noticeId = (e: WorldEvent) => `${e.seq}@${e.at}`;

/** Problems since the program was last opened, so one from before the page loaded is still seen. */
function recentProblems(events: WorldEvent[]): Notice[] {
  const opened = events.findLastIndex((e) => e.type === 'program.opened');
  return events.slice(opened + 1).flatMap((e) => (e.type === 'problem' ? [{ id: noticeId(e), text: e.text }] : []));
}

function useDismissed() {
  const [ids, setIds] = useState<string[]>(() => {
    try { return JSON.parse(sessionStorage.getItem('dismissed') ?? '[]') as string[]; } catch { return []; }
  });
  const dismiss = (id: string) => {
    const next = [...ids, id].slice(-200);
    setIds(next);
    try { sessionStorage.setItem('dismissed', JSON.stringify(next)); } catch { /* it only comes back on reload */ }
  };
  return { ids, dismiss };
}

export function App() {
  const { connected, state, events, speech, monitors, errors, send, dismissError } = useServer();
  const [logOpen, setLogOpen] = useState(false);
  const [file, setFile] = useState<OpenFile | null>(null);
  const dismissed = useDismissed();
  const problems = useMemo(() => recentProblems(events), [events]);
  const notices = [
    ...problems.filter((p) => !dismissed.ids.includes(p.id)).map((p) => ({ ...p, dismiss: () => dismissed.dismiss(p.id) })),
    ...errors.map((e) => ({ ...e, dismiss: () => dismissError(e.id) })),
  ];
  const robot = state?.robots[0];

  return (
    <div className="app">
      <header className="topbar">
        <h1>Agent Sweatshop</h1>
        {state && (
          <p className="total">
            Spent today, everyone: <strong>{usd(state.spentToday)}</strong> of {usd(state.caps.total)} limit
          </p>
        )}
        <button type="button" aria-expanded={logOpen} onClick={() => setLogOpen(!logOpen)}>{logOpen ? 'Close log' : 'Open log'}</button>
        {state?.stopped
          ? <button type="button" className="primary big" disabled={!connected} onClick={() => send({ t: 'startAll' })}>Let them work</button>
          : <button type="button" className="danger big" disabled={!connected || !state} onClick={() => send({ t: 'stopAll' })}>Stop everyone</button>}
      </header>

      <div className="notices">
        {!connected && (
          <p className="notice" role="status">
            {state ? 'Disconnected from the program. Trying to reconnect. What you see below may be out of date.' : 'Connecting to the program.'}
          </p>
        )}
        {connected && state?.stopped && <p className="notice" role="status">Everyone is stopped. Nobody works until you let them.</p>}
        {notices.map((n) => (
          <div key={n.id} className="notice bad" role="alert">
            <p>{n.text}</p>
            <button type="button" onClick={n.dismiss}>Dismiss</button>
          </div>
        ))}
      </div>

      {state && !robot && <p className="empty">There are no robots here.</p>}
      {state && robot && (
        <main className="floor">
          <div className="side">
            <RobotPanel key={robot.id} robot={robot} state={state} connected={connected} send={send} />
            <Tasks tasks={state.tasks} />
          </div>
          <Conversation robot={robot} state={state} events={events} speech={speech} connected={connected} send={send} />
          <div className="side">
            <MonitorScreen robot={robot} monitor={monitors[robot.id]} events={events} />
            <div className="papers">
              <Desk items={state.desk} robots={state.robots} connected={connected} send={send} open={setFile} />
              <ProjectFiles events={events} connected={connected} open={setFile} />
            </div>
          </div>
        </main>
      )}

      {logOpen && <Log events={events} robots={state?.robots ?? []} close={() => setLogOpen(false)} />}
      {file && <FileViewer key={file.url} file={file} close={() => setFile(null)} />}
    </div>
  );
}
