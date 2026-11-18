import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ColorModeProvider } from './context/ColorModeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { ConfirmProvider } from './context/ConfirmContext.jsx';
import { I18nProvider } from './context/I18nContext.jsx';
import { MaintenanceProvider } from './context/MaintenanceContext.jsx';
import { installChunkRecovery } from './navigation/chunkRecovery.js';
import './index.css';

installChunkRecovery();

// Register the Fleet PWA service worker (offline app-shell + write queue).
// Production only. Development must never serve stale cached JS while Fleet is being changed.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/fleet-sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'FLEET_SYNC_DONE') window.dispatchEvent(new CustomEvent('fleet-sync-done'));
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ColorModeProvider>
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <ToastProvider>
        <ConfirmProvider>
          <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <MaintenanceProvider>
              <AuthProvider>
                <I18nProvider>
                  <App />
                </I18nProvider>
              </AuthProvider>
            </MaintenanceProvider>
          </BrowserRouter>
        </ConfirmProvider>
        </ToastProvider>
      </LocalizationProvider>
    </ColorModeProvider>
  </React.StrictMode>
);
