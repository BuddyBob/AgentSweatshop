import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { FromPage, State, ToPage, WorldEvent } from '../../server/events.ts';

export interface LiveSpeech { robotId: string; text: string }
export interface Monitor { title: string; text: string; live: boolean }
export interface Notice { id: string; text: string }

interface Model {
  connected: boolean;
  /** The first state after connecting replaces everything; later ones are merged. */
  fresh: boolean;
  state: State | null;
  events: WorldEvent[];
  speech: Record<string, LiveSpeech>;
  monitors: Record<string, Monitor>;
  errors: Notice[];
}
type Action = { a: 'open' } | { a: 'close' } | { a: 'message'; m: ToPage; id: string } | { a: 'dismissError'; id: string };

const initial: Model = { connected: false, fresh: true, state: null, events: [], speech: {}, monitors: {}, errors: [] };

function merge(have: WorldEvent[], more: WorldEvent[]): WorldEvent[] {
  const last = have.at(-1)?.seq ?? -Infinity;
  if (more.length === 1 && more[0]!.seq > last) return [...have, more[0]!];
  const seen = new Set(have.map((e) => e.seq));
  const added: WorldEvent[] = [];
  for (const e of more) if (!seen.has(e.seq)) { seen.add(e.seq); added.push(e); }
  return added.length ? [...have, ...added].sort((x, y) => x.seq - y.seq) : have;
}

function onEvent(s: Model, e: WorldEvent): Model {
  const events = merge(s.events, [e]);
  if (events === s.events) return s;
  let { speech, monitors } = s;
  if (e.type === 'speech.ended' && speech[e.utteranceId]) {
    speech = { ...speech };
    delete speech[e.utteranceId];
  }
  if (e.actor.kind === 'robot') {
    const id = e.actor.id, mon = monitors[id];
    if (mon?.live) {
      const idle = e.type === 'activity.changed' && ['still', 'paused', 'out_of_money'].includes(e.activity);
      if (e.type === 'tool.ended' || idle) monitors = { ...monitors, [id]: { ...mon, live: false } };
    } else if (mon && e.type === 'tool.started') {
      // What is on the screen belongs to an earlier tool.
      monitors = { ...monitors };
      delete monitors[id];
    }
  }
  return { ...s, events, speech, monitors };
}

function reduce(s: Model, x: Action): Model {
  if (x.a === 'open') return { ...s, connected: true, fresh: true, speech: {}, monitors: {} };
  if (x.a === 'close') return { ...s, connected: false, speech: {}, monitors: {} };
  if (x.a === 'dismissError') return { ...s, errors: s.errors.filter((e) => e.id !== x.id) };
  const m = x.m;
  switch (m.t) {
    case 'state':
      return { ...s, fresh: false, state: m.state, events: merge(s.fresh ? [] : s.events, m.state.events) };
    case 'event': return onEvent(s, m.event);
    case 'live.speech':
      return { ...s, speech: { ...s.speech, [m.utteranceId]: { robotId: m.robotId, text: m.text } } };
    case 'live.monitor':
      return { ...s, monitors: { ...s.monitors, [m.robotId]: { title: m.title, text: m.text, live: true } } };
    case 'error': return { ...s, errors: [...s.errors, { id: x.id, text: m.text }] };
    default: return s;
  }
}

export function useServer() {
  const [model, dispatch] = useReducer(reduce, initial);
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    let done = false, wait = 500, timer = 0, count = 0;
    const connect = () => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => { if (!done) { wait = 500; dispatch({ a: 'open' }); } };
      ws.onmessage = (e) => {
        if (!done) dispatch({ a: 'message', m: JSON.parse(e.data) as ToPage, id: `error-${Date.now()}-${count++}` });
      };
      ws.onclose = () => {
        if (done) return;
        dispatch({ a: 'close' });
        timer = window.setTimeout(connect, wait);
        wait = Math.min(wait * 2, 5000);
      };
    };
    connect();
    return () => { done = true; clearTimeout(timer); socket.current?.close(); };
  }, []);

  /** Returns false if it could not be sent, so the caller can keep what was typed. */
  const send = useCallback((m: FromPage): boolean => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(JSON.stringify(m));
    return true;
  }, []);
  const dismissError = useCallback((id: string) => dispatch({ a: 'dismissError', id }), []);
  return { ...model, send, dismissError };
}
export type Send = ReturnType<typeof useServer>['send'];
