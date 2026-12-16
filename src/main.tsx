/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

const prototype = import.meta.env.VITE_RELEASE_PROTOTYPE === '1'
  || (import.meta.env.DEV && new URLSearchParams(location.search).get('prototype') === 'repository');
createRoot(document.getElementById('root')!).render(<App prototype={prototype} />);
