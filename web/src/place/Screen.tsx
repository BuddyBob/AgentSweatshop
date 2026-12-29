import { memo, useEffect, useMemo, useRef } from 'react';
import { DESKS } from '../../../server/world.ts';
import { Sheet, wrap } from './kit.ts';

/** The glass of one bulky monitor, showing what that robot's computer is really showing. */
export const Screen = memo(function Screen({ desk, title, text, live, on }: { desk: number; title: string; text: string; live: boolean; on: boolean }) {
  const sheet = useMemo(() => new Sheet(448, 336), []);
  const want = useRef({ title, text, live, on }), timer = useRef(0);
  want.current = { title, text, live, on };
  useEffect(() => {
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      const { g } = sheet, w = want.current;
      g.fillStyle = w.on ? '#0f1a10' : '#0a0c0a'; g.fillRect(0, 0, 448, 336);
      if (w.on) {
        g.font = '15px ui-monospace, Menlo, Consolas, monospace'; g.textAlign = 'left';
        g.fillStyle = w.live ? '#2c4a2a' : '#1a2a1a'; g.fillRect(0, 0, 448, 28);
        g.fillStyle = '#d5f0b4'; g.fillText(w.title.slice(0, 46), 10, 19);
        g.fillStyle = w.live ? '#b4dc90' : '#64805a';
        wrap(g, w.text.slice(-2400).replaceAll('\t', '  '), 428).slice(-15).forEach((l, i) => g.fillText(l, 10, 50 + i * 19));
        g.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < 336; y += 4) g.fillRect(0, y, 448, 1);
      }
      sheet.texture.needsUpdate = true;
    }, 150);
  }, [sheet, title, text, live, on]);
  useEffect(() => () => { clearTimeout(timer.current); timer.current = 0; }, []);
  const d = DESKS[desk]!;
  return (
    <mesh position={[d.x + 0.3 - 0.0605 * Math.sin(0.25), 1.035, d.z + 0.02 + 0.0615]} rotation={[0, -0.25, 0]}>
      <planeGeometry args={[0.47, 0.36]} /><meshBasicMaterial map={sheet.texture} toneMapped={false} />
    </mesh>
  );
});
