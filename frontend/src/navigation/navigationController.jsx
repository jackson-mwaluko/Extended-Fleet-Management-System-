import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { prefetchRoute } from '../utils/prefetchRoute.js';

const NavigationContext = createContext(null);

export function useNavigationLoading() {
  return useContext(NavigationContext);
}

function ProgressBar({ visible }) {
  if (!visible) return null;
  return (
    <div className="fleet-nav-progress" role="progressbar" aria-label="Loading page" aria-busy="true">
      <div className="fleet-nav-progress__bar" />
    </div>
  );
}

/**
 * Global navigation chrome: a top progress bar that starts the instant an
 * in-app link is clicked (or Back/Forward is used) and stays up while a lazy
 * route is still downloading.
 */
export function NavigationProvider({ children }) {
  const location = useLocation();
  const [navPending, setNavPending] = useState(false);
  const [contentPending, setContentPending] = useState(0);
  const firstLocation = useRef(true);

  const start = useCallback(() => setNavPending(true), []);
  const beginContent = useCallback(() => setContentPending((n) => n + 1), []);
  const endContent = useCallback(() => setContentPending((n) => Math.max(0, n - 1)), []);

  useEffect(() => {
    if (firstLocation.current) {
      firstLocation.current = false;
      return undefined;
    }
    setNavPending(true);
    const hide = window.setTimeout(() => setNavPending(false), 120);
    return () => window.clearTimeout(hide);
  }, [location.key]);

  useEffect(() => {
    const warmLink = (anchor) => {
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      let url;
      try { url = new URL(anchor.href, window.location.origin); } catch { return; }
      if (url.origin !== window.location.origin) return;
      if (anchor.target && anchor.target !== '_self') return;
      prefetchRoute(`${url.pathname}${url.search || ''}`);
    };
    const onPointerDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      warmLink(event.target.closest?.('a[href]'));
    };
    const onClick = (event) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      const anchor = event.target.closest?.('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      let url;
      try { url = new URL(anchor.href, window.location.origin); } catch { return; }
      if (url.origin !== window.location.origin) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [start]);

  useEffect(() => {
    const onPop = () => start();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [start]);

  const value = useMemo(() => ({
    pending: navPending || contentPending > 0,
    start,
    beginContent,
    endContent,
  }), [navPending, contentPending, start, beginContent, endContent]);

  return (
    <NavigationContext.Provider value={value}>
      <ProgressBar visible={value.pending} />
      {children}
    </NavigationContext.Provider>
  );
}

export default NavigationProvider;
