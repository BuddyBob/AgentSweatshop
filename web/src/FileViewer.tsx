import { useEffect, useRef, useState } from 'react';

export interface OpenFile { path: string; url: string }
export const fileUrl = (place: string, path: string) => `/files/${place}/${path.split('/').map(encodeURIComponent).join('/')}`;

const MOST = 500_000;

/** Robots write these files, so nothing in them is ever run or treated as part of this page. */
export function FileViewer({ file, close }: { file: OpenFile; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState(false);
  const isHtml = /\.html?$/i.test(file.path);
  const isImage = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(file.path);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="viewer" onClose={close} aria-labelledby="file-title">
      <div className="title-row">
        <h2 id="file-title">{file.path}</h2>
        {isHtml && <button type="button" aria-pressed={source} onClick={() => setSource(!source)}>Show source</button>}
        <a className="button" href={file.url} download={file.path.split('/').at(-1)}>Download</a>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {isHtml && !source ? <iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={file.url} title={file.path} />
        : isImage ? <Picture file={file} />
        : <Text url={file.url} />}
    </dialog>
  );
}

function Picture({ file }: { file: OpenFile }) {
  const [failed, setFailed] = useState(false);
  return failed ? <p className="empty">This picture could not be shown.</p>
    : <div className="picture"><img src={file.url} alt={file.path} referrerPolicy="no-referrer" onError={() => setFailed(true)} /></div>;
}

function Text({ url }: { url: string }) {
  const [got, setGot] = useState<{ text?: string; problem?: string }>({});
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: stop.signal });
        if (!res.ok) return setGot({ problem: res.status === 404 ? 'This file is no longer there.' : `The file could not be opened (${res.status}).` });
        const text = await res.text();
        setGot(text.slice(0, 8000).includes('\0') ? { problem: 'This kind of file cannot be shown here. You can download it.' } : { text });
      } catch {
        if (!stop.signal.aborted) setGot({ problem: 'The file could not be opened.' });
      }
    })();
    return () => stop.abort();
  }, [url]);
  if (got.problem) return <p className="empty" role="status">{got.problem}</p>;
  if (got.text === undefined) return <p className="empty">Opening.</p>;
  return (
    <>
      {got.text.length > MOST && <p className="muted">Only the first part of this file is shown. Download it to read the rest.</p>}
      <pre className="text" tabIndex={0}>{got.text.slice(0, MOST) || 'This file is empty.'}</pre>
    </>
  );
}
