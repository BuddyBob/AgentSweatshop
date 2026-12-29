import { Canvas } from '@react-three/fiber';
import { memo, useEffect, useMemo, useState } from 'react';
import type { DeskItem, FromPage, RobotView, WorldEvent } from '../../../server/events.ts';
import { DESKS, OFFICE_Y, REVIEW } from '../../../server/world.ts';
import type { LiveSpeech, Monitor } from '../useServer.ts';
import { lastTool } from '../MonitorScreen.tsx';
import { Building } from './Building.tsx';
import { Player, type Near } from './Player.tsx';
import { Robot } from './Robot.tsx';
import { Screen } from './Screen.tsx';

/** What each robot can be seen saying: as it speaks, then for as long as it takes to read. */
function useBubbles(events: WorldEvent[], speech: Record<string, LiveSpeech>): Record<string, string> {
  const [, tick] = useState(0);
  const now = Date.now(), out: Record<string, string> = {}; let next = Infinity;
  for (let i = events.length - 1; i >= 0 && now - Date.parse(events[i]!.at) < 45_000; i--) {
    const e = events[i]!;
    if (e.type !== 'speech.ended' || e.actor.kind !== 'robot' || e.bossHears === false || out[e.actor.id] || !e.heardText) continue;
    const left = Date.parse(e.at) + Math.min(40_000, 4000 + e.heardText.length * 65) - now;
    if (left > 0) { out[e.actor.id] = e.heardText; next = Math.min(next, left); }
  }
  for (const s of Object.values(speech)) if (s.text) out[s.robotId] = s.text;
  useEffect(() => { if (next === Infinity) return; const t = setTimeout(() => tick((n) => n + 1), next + 30); return () => clearTimeout(t); });
  return out;
}

const Papers = memo(function Papers({ n }: { n: number }) {
  return <>{Array.from({ length: Math.min(n, 12) }, (_, i) => (
    <mesh key={i} position={[REVIEW.x - 0.35 + (i % 3) * 0.35, OFFICE_Y + 0.81 + Math.floor(i / 3) * 0.03, REVIEW.z + 0.1]} rotation={[0, (i * 1.3) % 0.5 - 0.2, 0]} castShadow>
      <boxGeometry args={[0.22, 0.025, 0.3]} /><meshLambertMaterial color="#e6e3cf" />
    </mesh>))}</>;
});

interface Props {
  robots: RobotView[]; desk: DeskItem[]; events: WorldEvent[]; speech: Record<string, LiveSpeech>; monitors: Record<string, Monitor>;
  busy: boolean; talkingTo: string | null; send: (m: FromPage) => boolean; onNear: (n: Near) => void;
}
export function Place({ robots, desk, events, speech, monitors, busy, talkingTo, send, onNear }: Props) {
  const says = useBubbles(events, speech);
  const last = useMemo(() => new Map(robots.map((r) => [r.id, lastTool(events, r)])), [events, robots]);
  const [canDraw] = useState(() => { const g = document.createElement('canvas').getContext('webgl2'); g?.getExtension('WEBGL_lose_context')?.loseContext(); return !!g; });
  if (!canDraw) return <p className="empty">This browser can't show 3D. Turn on hardware acceleration in its settings, or open this page in Chrome, Safari or Firefox.</p>;
  return (
    <Canvas shadows="percentage" dpr={[1, 1.5]} camera={{ fov: 68, near: 0.05, far: 60 }} gl={{ antialias: true, powerPreference: 'default' }} onCreated={({ gl }) => { gl.toneMappingExposure = 1.15; }}>
      <Building />
      {DESKS.map((_, i) => {
        const r = robots.find((x) => x.desk === i), m = r && monitors[r.id];
        return <Screen key={i} desk={i} on={!!r && r.activity !== 'paused' && r.activity !== 'out_of_money'} live={!!m?.live} title={(m?.live ? m.title : r && last.get(r.id)) ?? 'Ready'} text={m?.text ?? ''} />;
      })}
      {robots.map((r) => <Robot key={r.id} robot={r} says={says[r.id] ?? null} addressed={talkingTo === r.id || talkingTo === 'room'} />)}
      <Papers n={desk.filter((d) => d.status === 'waiting').length} />
      <Player robots={robots} busy={busy} facing={talkingTo === 'room' ? null : talkingTo} send={send} onNear={onNear} />
    </Canvas>
  );
}
