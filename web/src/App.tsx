import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { WorldEvent } from '../../server/events.ts';
import { Conversation } from './Conversation.tsx';
import { Desk } from './Desk.tsx';
import { FileViewer, type OpenFile } from './FileViewer.tsx';
import { Log } from './Log.tsx';
import { MonitorScreen } from './MonitorScreen.tsx';
import { Place } from './place/Place.tsx';
import type { Near } from './place/Player.tsx';
import { me } from './place/me.ts';
import { sound } from './place/sound.ts';
import { ProjectFiles } from './ProjectFiles.tsx';
import { Staff } from './Staff.tsx';
import { Tasks } from './Tasks.tsx';
import { useServer, type Notice } from './useServer.ts';
import { usd, whyBroke } from './words.ts';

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

type Panel = { p: 'talk'; id: string } | { p: 'shout' } | { p: 'monitor'; id: string } | { p: 'desk' } | { p: 'staff'; id?: string } | { p: 'log' };

function Side({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <aside className={wide ? 'side wide' : 'side'} aria-label={title}>
      <div className="title-row"><h2>{title}</h2><button type="button" onClick={close}>Close (Esc)</button></div>
      {children}
    </aside>
  );
}

export function App() {
  const { connected, state, events, speech, monitors, errors, send, dismissError } = useServer();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [near, setNear] = useState<Near>(null);
  const [entered, setEntered] = useState(false);
  const [locked, setLocked] = useState(false);
  const [muted, setMuted] = useState(sound.muted);
  const [file, setFile] = useState<OpenFile | null>(null);
  const dismissed = useDismissed();
  const problems = useMemo(() => recentProblems(events), [events]);
  const notices = [
    ...problems.filter((p) => !dismissed.ids.includes(p.id)).map((p) => ({ ...p, dismiss: () => dismissed.dismiss(p.id) })),
    ...errors.map((e) => ({ ...e, dismiss: () => dismissError(e.id) })),
  ];
  const robot = (id?: string) => state?.robots.find((r) => r.id === id) ?? null;
  const close = useCallback(() => setPanel(null), []);
  const busy = !entered || !!panel || !!file;
  const nearRobot = near?.kind === 'robot' ? robot(near.id) : null;

  useEffect(() => { if (busy) document.exitPointerLock(); }, [busy]);
  useEffect(() => {
    const f = () => setLocked(!!document.pointerLockElement);
    document.addEventListener('pointerlockchange', f); return () => document.removeEventListener('pointerlockchange', f);
  }, []);
  // Stand where you stood when the program was last closed.
  const known = !!state;
  useEffect(() => { if (state) { me.x = state.boss.x; me.z = state.boss.z; } }, [known]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (file) return;
      if (e.key === 'Escape' && panel) { e.preventDefault(); return close(); }
      if (busy || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const go = (p: Panel) => { e.preventDefault(); setPanel(p); };
      if (e.code === 'KeyE' && near) go(near.kind === 'robot' ? { p: 'talk', id: near.id } : { p: 'desk' });
      else if (e.code === 'KeyF' && near?.kind === 'robot') go({ p: 'monitor', id: near.id });
      else if (e.code === 'KeyT') go({ p: 'shout' });
      else if (e.code === 'KeyP') go({ p: 'staff', id: near?.kind === 'robot' ? near.id : undefined });
      else if (e.code === 'KeyL') go({ p: 'log' });
    };
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey);
  }, [busy, file, near, panel, close]);

  const watched = panel?.p === 'monitor' ? robot(panel.id) : null, talking = panel?.p === 'talk' ? robot(panel.id) : null;
  const waiting = state?.desk.filter((d) => d.status === 'waiting').length ?? 0;
  const broke = !!state?.robots.length && state.robots.every((r) => whyBroke(r, state));

  return (
    <div className="app">
      {state && <Place robots={state.robots} desk={state.desk} events={events} speech={speech} monitors={monitors} busy={busy} send={send} onNear={setNear}
        talkingTo={talking ? talking.id : panel?.p === 'shout' ? 'room' : null} />}

      <header className="topbar">
        {state && <p className="total">Spent today <strong>{usd(state.spentToday)}</strong> of {usd(state.caps.total)}</p>}
        <button type="button" onClick={() => setPanel({ p: 'staff' })} disabled={!state}>Staff and money</button>
        <button type="button" onClick={() => setPanel({ p: 'log' })}>Log</button>
        <button type="button" aria-pressed={muted} onClick={() => { sound.start(); sound.setMuted(!muted); setMuted(!muted); }}>{muted ? 'Sound off' : 'Sound on'}</button>
        {state?.stopped
          ? <button type="button" className="primary" disabled={!connected} onClick={() => send({ t: 'startAll' })}>Let them work</button>
          : <button type="button" className="danger" disabled={!connected || !state} onClick={() => send({ t: 'stopAll' })}>Stop everyone</button>}
      </header>

      <div className="notices">
        {!connected && <p className="notice" role="status">{state ? 'Disconnected from the program. Trying to reconnect.' : 'Connecting to the program.'}</p>}
        {connected && state?.stopped && <p className="notice" role="status">Everyone is stopped. Nobody works until you let them.</p>}
        {connected && entered && broke && !panel && <p className="notice" role="status">Nobody has money to think with. Press P to pay them.</p>}
        {notices.map((n) => (
          <div key={n.id} className="notice bad" role="alert"><p>{n.text}</p><button type="button" onClick={n.dismiss}>Dismiss</button></div>
        ))}
      </div>

      {entered && !panel && !file && (
        <div className="prompt" role="status">
          {nearRobot && <p><kbd>E</kbd> Talk to {nearRobot.name} <kbd>F</kbd> Watch their screen <kbd>P</kbd> Pay or pause</p>}
          {near?.kind === 'review' && <p><kbd>E</kbd> Look through your desk{waiting > 0 && ` (${waiting} waiting)`}</p>}
          {!near && waiting > 0 && <p>{waiting === 1 ? 'Something is' : `${waiting} things are`} waiting on the desk in your office.</p>}
          {!locked && <p className="muted">Click the room to look around with the mouse.</p>}
        </div>
      )}
      {!entered && state && (
        <div className="enter">
          <div>
            <h1>Agent Sweatshop</h1>
            <dl>
              <dt><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></dt><dd>Walk. Hold Shift to run</dd>
              <dt>Mouse, or <kbd>←</kbd> <kbd>→</kbd></dt><dd>Look around</dd>
              <dt><kbd>E</kbd></dt><dd>Talk to a robot, or open your desk</dd>
              <dt><kbd>F</kbd></dt><dd>Watch a robot's screen</dd>
              <dt><kbd>T</kbd></dt><dd>Shout to the whole room</dd>
              <dt><kbd>P</kbd></dt><dd>Staff and money</dd>
              <dt><kbd>L</kbd></dt><dd>Log</dd>
              <dt><kbd>V</kbd></dt><dd>Switch between seeing yourself and first person</dd>
              <dt><kbd>Esc</kbd></dt><dd>Let go of the mouse, or close what's open</dd>
            </dl>
            <button type="button" className="primary big" autoFocus onClick={() => { sound.start(); setEntered(true); void Promise.resolve(document.querySelector('canvas')?.requestPointerLock()).catch(() => {}); }}>Walk in</button>
          </div>
        </div>
      )}

      {state && (talking || panel?.p === 'shout') && (
        <Side title={talking ? `Talking to ${talking.name}` : 'Shouting to the room'} close={close}>
          <Conversation key={talking?.id ?? 'room'} robot={talking} state={state} events={events} speech={speech} connected={connected} send={send} />
        </Side>
      )}
      {watched && <Side title={`Watching ${watched.name}`} close={close} wide><MonitorScreen robot={watched} monitor={monitors[watched.id]} events={events} /></Side>}
      {state && panel?.p === 'desk' && (
        <Side title="Your office" close={close}>
          <Desk items={state.desk} robots={state.robots} connected={connected} send={send} open={setFile} />
          <Tasks tasks={state.tasks} />
          <ProjectFiles events={events} connected={connected} open={setFile} />
        </Side>
      )}
      {state && panel?.p === 'staff' && <Side title="Staff and money" close={close}><Staff state={state} connected={connected} send={send} first={panel.id} /></Side>}
      {panel?.p === 'log' && <Log events={events} robots={state?.robots ?? []} close={close} />}
      {file && <FileViewer key={file.url} file={file} close={() => setFile(null)} />}
    </div>
  );
}
