import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkspaceBoundary, observeWindowErrors } from './components/WorkspaceBoundary';
import { App } from './App';
import { WindowOperationNotice } from './components/WindowOperationNotice';
import './styles.css';
import './shell.css';
import './workbench.css';
import './viewer.css';
import './matching.css';
import './ingest.css';
import './selection.css';
import './classification.css';
import './plans.css';
import './execution.css';
import './entry.css';
import './preferences.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('找不到应用挂载节点');
}

const stopObserving = observeWindowErrors();
window.addEventListener('pagehide', stopObserving, { once: true });

createRoot(root).render(
  <StrictMode>
    <WorkspaceBoundary>
      {safe => <><WindowOperationNotice /><App startAtReconcile={safe} /></>}
    </WorkspaceBoundary>
  </StrictMode>,
);
