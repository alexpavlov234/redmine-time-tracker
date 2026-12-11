import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initAppStorage } from './services/appStorage';

async function bootstrap() {
  try {
    await initAppStorage();
  } catch (err) {
    console.warn('[main] Failed to initialize server app storage; continuing with local cache:', err);
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
