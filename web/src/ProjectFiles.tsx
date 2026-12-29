import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorldEvent } from '../../server/events.ts';
import { fileUrl, type OpenFile } from './FileViewer.tsx';
import { clock, fileSize } from './words.ts';

interface Entry { path: string; size: number; mtime: number | string }

export function ProjectFiles({ events, connected, open }: { events: WorldEvent[]; connected: boolean; open: (f: OpenFile) => void }) {
  const [files, setFiles] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const toolEnds = useMemo(() => events.findLast((e) => e.type === 'tool.ended')?.seq, [events]);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const res = await fetch('/api/project', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { files: Entry[] };
      if (mine !== latest.current) return;
      setFiles(body.files.toSorted((a, b) => a.path.localeCompare(b.path)));
      setFailed(false);
    } catch {
      if (mine === latest.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(refresh, 200); // Tools often end in bursts.
    return () => clearTimeout(timer);
  }, [connected, toolEnds, refresh]);

  return (
    <section className="panel" aria-labelledby="project-title">
      <div className="title-row">
        <h2 id="project-title">Project files</h2>
        <button type="button" onClick={refresh}>Refresh</button>
      </div>
      {failed && <p className="broke" role="status">The file list could not be read.</p>}
      {files?.length === 0 && <p className="muted">The project folder is empty.</p>}
      <ul className="files">
        {files?.map((f) => (
          <li key={f.path}>
            <button type="button" className="file" onClick={() => open({ path: f.path, url: fileUrl('project', f.path) })}>{f.path}</button>
            <span className="muted">{fileSize(f.size)}, {clock(new Date(f.mtime).toISOString())}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
