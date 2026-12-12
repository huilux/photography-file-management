import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { WindowOperationNotice } from './components/WindowOperationNotice';
import './styles.css';
import './workbench.css';
import './shell.css';
import './matching.css';
import './ingest.css';
import './preferences.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('找不到应用挂载节点');
}

createRoot(root).render(
  <StrictMode>
    <WindowOperationNotice />
    <App />
  </StrictMode>,
);
