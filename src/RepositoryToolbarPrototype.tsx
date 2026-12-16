import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import './repository-prototype.css';

export const sampleRepositories = ['/Projects/storefront', '/Projects/order-service', '/Projects/deploy-tools'];
const nameOf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
const listKey = 'git-release:repositories';
const currentKey = 'git-release:last-repo';
type Props = {
  prototype: boolean;
  current: string;
  busy: boolean;
  switchTo: (path: string) => Promise<string>;
  fetchOrigin: () => Promise<void>;
  removeCurrent: (path: string) => void;
};

export default function RepositoryToolbarPrototype({ prototype, current, busy, switchTo, fetchOrigin, removeCurrent }: Props) {
  const [repositories, setRepositories] = useState<string[]>(() => {
    if (prototype) return sampleRepositories;
    const previous = localStorage.getItem(currentKey);
    const stored = localStorage.getItem(listKey);
    return stored ? JSON.parse(stored) : previous ? [previous] : [];
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [removing, setRemoving] = useState('');
  const removeDialog = useRef<HTMLDialogElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const disabled = busy || pending;
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');
  const [path, setPath] = useState('');
  const [fetched, setFetched] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const matching = repositories.filter((repo) => repo.toLowerCase().includes(filter.trim().toLowerCase()));
  const [initialRepository] = useState(() => prototype ? null : localStorage.getItem(currentKey));

  useEffect(() => {
    if (initialRepository) void select(initialRepository);
    // Restore the saved repository once, when the toolbar mounts.
  }, [initialRepository]);

  useEffect(() => {
    if (!expanded) return;
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuBox.current?.contains(target)) setMenu(null);
      if (!panel.current?.contains(target)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setMenu(null);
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

  async function select(repo: string, adding = false) {
    setPending(true);
    setError('');
    try {
      const resolved = await switchTo(repo);
      const next = [...new Set(repositories.map((path) => path === repo ? resolved : path).concat(resolved))];
      setRepositories(next);
      if (!prototype) {
        localStorage.setItem(listKey, JSON.stringify(next));
        localStorage.setItem(currentKey, resolved);
      }
      if (adding) dialog.current?.close();
      setExpanded(false);
      toggle.current?.focus();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  }

  async function runMenu(action: 'terminal' | 'reveal', path: string) {
    setMenu(null);
    setError('');
    try {
      if (prototype) return;
      await invoke('open_repository_location', { repo: path, terminal: action === 'terminal' });
    } catch (cause) {
      setError(String(cause));
    }
  }

  function showMenu(path: string, x: number, y: number) {
    setMenu({ path, x: Math.min(x, window.innerWidth - 205), y: Math.min(y, window.innerHeight - 145) });
  }

  async function fetch() {
    setPending(true);
    setError('');
    try {
      await fetchOrigin();
      setFetched(current);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  }

  return <header className="prototype-toolbar">
    <div className="prototype-repositories" ref={panel}>
      <button className="prototype-tile prototype-current" ref={toggle} type="button" aria-expanded={expanded}
        aria-controls="prototype-repository-list" disabled={disabled} onClick={() => { setFilter(''); setExpanded(!expanded); }}>
        <span className="prototype-tile-caption">Current repository</span>
        <strong title={current}>{nameOf(current) || 'Select a repository'}</strong>
        <span className="prototype-chevron" aria-hidden="true" />
      </button>
      {expanded && <div className="prototype-dropdown" id="prototype-repository-list">
        <div className="prototype-dropdown-tools">
          <input type="search" aria-label="Filter repositories" placeholder="Filter" autoFocus value={filter} onChange={(event) => setFilter(event.target.value)} />
          <button type="button" onClick={() => { setPath(''); setError(''); setExpanded(false); dialog.current?.showModal(); }}>Add</button>
        </div>
        {matching.length ? <ul>
          {matching.map((repo) => <li key={repo}>
            <button type="button" aria-current={repo === current ? 'true' : undefined} disabled={disabled} onClick={() => void select(repo)}
              onContextMenu={(event) => { event.preventDefault(); showMenu(repo, event.clientX, event.clientY); }}
              onKeyDown={(event) => {
                if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                event.preventDefault();
                const bounds = event.currentTarget.getBoundingClientRect();
                showMenu(repo, bounds.left, bounds.bottom);
              }}>
              <strong>{nameOf(repo)}</strong><span title={repo}>{repo}</span>
            </button>
          </li>)}
        </ul> : <p className="prototype-no-match">No matching repositories</p>}
      </div>}
      {expanded && menu && <div className="repository-context-menu" role="menu" aria-label={nameOf(menu.path)}
        ref={menuBox} style={{ left: menu.x, top: menu.y }}>
        <div role="group">
          <button type="button" role="menuitem" autoFocus onClick={() => void runMenu('terminal', menu.path)}>Open in Terminal</button>
          <button type="button" role="menuitem" onClick={() => void runMenu('reveal', menu.path)}>
            {navigator.userAgent.includes('Windows') ? 'Reveal in File Explorer' : 'Reveal in Finder'}
          </button>
        </div>
        <div role="separator" />
        <div role="group">
          <button type="button" role="menuitem" onClick={() => {
            setRemoving(menu.path);
            setMenu(null);
            setExpanded(false);
            removeDialog.current?.showModal();
          }}>Remove...</button>
        </div>
      </div>}
    </div>
    <button className="prototype-tile prototype-fetch" type="button" disabled={disabled || !current}
      onClick={() => void fetch()}>
      <strong>Fetch Origin</strong>
      {fetched === current && <span className="prototype-tile-caption">Fetched just now</span>}
    </button>

    {error && !dialog.current?.open && <div className="repository-toolbar-error" role="alert">
      <span>{error}</span><button type="button" onClick={() => setError('')}>关闭</button>
    </div>}

    <dialog className="prototype-add-dialog" ref={dialog} aria-labelledby="prototype-add-title"
      onClose={() => { setError(''); toggle.current?.focus(); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const value = path.trim();
        if (value && !disabled) void select(value, true);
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
          {error && <p role="alert" className="repository-dialog-error">{error}</p>}
        </div>
        <footer className="prototype-dialog-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="prototype-add-primary" type="submit" disabled={disabled || !path.trim()}>Add</button>
        </footer>
      </form>
    </dialog>

    <dialog className="prototype-add-dialog" ref={removeDialog} aria-labelledby="repository-remove-title"
      onClose={() => toggle.current?.focus()}>
      <div className="prototype-dialog-body">
        <h2 id="repository-remove-title">Remove repository?</h2>
        <p>Remove <strong>{nameOf(removing)}</strong> from the repository list.</p>
      </div>
      <footer className="prototype-dialog-actions">
        <button type="button" autoFocus onClick={() => removeDialog.current?.close()}>Cancel</button>
        <button type="button" className="prototype-add-primary" onClick={() => {
          const next = repositories.filter((path) => path !== removing);
          setRepositories(next);
          if (!prototype) {
            localStorage.setItem(listKey, JSON.stringify(next));
            if (current === removing || localStorage.getItem(currentKey) === removing) localStorage.removeItem(currentKey);
          }
          removeCurrent(removing);
          removeDialog.current?.close();
        }}>Remove</button>
      </footer>
    </dialog>
  </header>;
}
