import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import './repository-prototype.css';

export const sampleRepositories = ['/Projects/storefront', '/Projects/order-service', '/Projects/deploy-tools'];
const nameOf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
type Props = { current: string; busy: boolean; switchTo: (path: string) => void; fetchOrigin: () => void };

export default function RepositoryToolbarPrototype({ current, busy, switchTo, fetchOrigin }: Props) {
  const [repositories, setRepositories] = useState(sampleRepositories);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');
  const [path, setPath] = useState('');
  const [fetched, setFetched] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const matching = repositories.filter((repo) => repo.toLowerCase().includes(filter.trim().toLowerCase()));

  useEffect(() => {
    if (!expanded) return;
    function outside(event: PointerEvent) {
      if (!panel.current?.contains(event.target as Node)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setExpanded(false);
      toggle.current?.focus();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);

  async function choose() {
    if (!isTauri()) {
      const browser = window as Window & { showDirectoryPicker?: () => Promise<{ name: string }> };
      if (browser.showDirectoryPicker) {
        try {
          setPath((await browser.showDirectoryPicker()).name);
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          picker.current?.click();
        }
        return;
      }
      picker.current?.click();
      return;
    }
    const selected = await open({ directory: true, multiple: false, title: 'Choose repository folder' });
    if (typeof selected === 'string') setPath(selected);
  }

  function select(repo: string) {
    setExpanded(false);
    switchTo(repo);
    toggle.current?.focus();
  }

  return <header className="prototype-toolbar">
    <div className="prototype-repositories" ref={panel}>
      <button className="prototype-tile prototype-current" ref={toggle} type="button" aria-expanded={expanded}
        aria-controls="prototype-repository-list" disabled={busy} onClick={() => { setFilter(''); setExpanded(!expanded); }}>
        <span className="prototype-tile-caption">Current repository</span>
        <strong title={current}>{nameOf(current) || 'Select a repository'}</strong>
        <span className="prototype-chevron" aria-hidden="true" />
      </button>
      {expanded && <div className="prototype-dropdown" id="prototype-repository-list">
        <div className="prototype-dropdown-tools">
          <input type="search" aria-label="Filter repositories" placeholder="Filter" autoFocus value={filter} onChange={(event) => setFilter(event.target.value)} />
          <button type="button" onClick={() => { setPath(''); setExpanded(false); dialog.current?.showModal(); }}>Add</button>
        </div>
        {matching.length ? <ul>
          {matching.map((repo) => <li key={repo}>
            <button type="button" aria-current={repo === current ? 'true' : undefined} onClick={() => select(repo)}>
              <strong>{nameOf(repo)}</strong><span title={repo}>{repo}</span>
            </button>
          </li>)}
        </ul> : <p className="prototype-no-match">No matching repositories</p>}
      </div>}
    </div>
    <button className="prototype-tile prototype-fetch" type="button" disabled={busy || !current}
      onClick={() => { fetchOrigin(); setFetched(current); }}>
      <strong>Fetch Origin</strong>
      {fetched === current && <span className="prototype-tile-caption">Fetched just now</span>}
    </button>

    <dialog className="prototype-add-dialog" ref={dialog} aria-labelledby="prototype-add-title"
      onClose={() => toggle.current?.focus()}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const value = path.trim();
        if (!value) return;
        if (!repositories.includes(value)) setRepositories([...repositories, value]);
        dialog.current?.close();
        select(value);
      }}>
        <div className="prototype-dialog-body">
          <h2 id="prototype-add-title">Add repository</h2>
          <label htmlFor="prototype-local-path">Local path</label>
          <div className="prototype-path-row">
            <input id="prototype-local-path" autoFocus value={path} onChange={(event) => setPath(event.target.value)} />
            <button type="button" onClick={() => void choose()}>Choose…</button>
            <input hidden ref={picker} type="file" {...{ webkitdirectory: '' }}
              onChange={(event) => {
                const folder = event.currentTarget.files?.[0]?.webkitRelativePath.split('/')[0];
                if (folder) setPath(folder);
                event.currentTarget.value = '';
              }} />
          </div>
        </div>
        <footer className="prototype-dialog-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="prototype-add-primary" type="submit" disabled={!path.trim()}>Add</button>
        </footer>
      </form>
    </dialog>
  </header>;
}
