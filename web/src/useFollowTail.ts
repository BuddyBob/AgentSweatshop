import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Keeps a scrolling box at its end as it grows, unless the reader has scrolled up. */
export function useFollowTail<T extends HTMLElement>(content: unknown) {
  const box = useRef<T>(null);
  const following = useRef(true);
  const height = useRef(0);
  const [behind, setBehind] = useState(false);

  const toEnd = useCallback(() => {
    following.current = true;
    setBehind(false);
    if (!box.current) return;
    height.current = box.current.clientHeight;
    box.current.scrollTop = box.current.scrollHeight;
  }, []);
  const onScroll = useCallback(() => {
    const b = box.current;
    if (!b) return;
    // A box that changed size moved by itself; the reader did not scroll it.
    if (following.current && b.clientHeight !== height.current) return toEnd();
    following.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24;
    setBehind(!following.current);
  }, [toEnd]);

  useLayoutEffect(() => { if (following.current) toEnd(); }, [content, toEnd]);
  useEffect(() => {
    const seen = new ResizeObserver(() => { if (following.current) toEnd(); });
    if (box.current) seen.observe(box.current);
    return () => seen.disconnect();
  }, [toEnd]);
  return { box, onScroll, behind, toEnd };
}
