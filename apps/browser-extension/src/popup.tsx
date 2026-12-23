import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './popup/app';
import './popup.css';

const root = document.getElementById('root');
if (!root) throw new Error('popup.html has no #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
