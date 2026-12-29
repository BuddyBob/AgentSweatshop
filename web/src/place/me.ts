import { BOSS_START, type Point } from '../../../server/world.ts';
/** The boss's body on this page. Changes every frame, so it lives outside React. */
export const me = { ...BOSS_START, yaw: 0, pitch: -0.12, first: localStorage.getItem('view') === 'first', robots: new Map<string, Point>() };
