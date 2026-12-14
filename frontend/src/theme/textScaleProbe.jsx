/*
 * Test helper: render a page at two text sizes and report every piece of text
 * that does not follow the Text size setting, or that falls back to MUI's
 * default body size (1rem) instead of the shared TYPE scale.
 */
import { render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { buildTheme } from './theme.js';

function fontSizeOf(el) {
  let e = el; let fs = '';
  while (e && !(fs = getComputedStyle(e).fontSize)) e = e.parentElement;
  return fs || '';
}

function texts(container) {
  const out = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent.replace(/[​\s]+/g, ' ').trim();
    if (!t || /^\p{Extended_Pictographic}+$/u.test(t)) continue;
    // MUI's outlined-field notch repeats the label in a hidden <legend> sized in em.
    if (n.parentElement?.closest('legend')) continue;
    out.push({ text: t.slice(0, 40), size: fontSizeOf(n.parentElement) });
  }
  return out;
}

/**
 * Renders `element` at each scale after `ready()` resolves; returns the lists.
 * { portals: true } also reads drawers, dialogs and menus (rendered outside the container).
 */
export async function textAtScales(element, ready, scales = [0.6, 1.5], { portals = false } = {}) {
  const lists = [];
  for (const fontScale of scales) {
    const { container, unmount } = render(<ThemeProvider theme={buildTheme('light', { fontScale })}><MemoryRouter>{element}</MemoryRouter></ThemeProvider>);
    await ready();
    lists.push(texts(portals ? document.body : container));
    unmount();
  }
  return lists;
}

/** Text whose size is the same at both scales, or MUI's unscaled-looking default body size. */
export function textSizeProblems([small, big]) {
  const problems = [];
  small.forEach((s, i) => {
    if (big[i] && s.size === big[i].size) problems.push(`does not scale: "${s.text}" (${s.size})`);
  });
  return problems;
}

/** Text left at MUI's default body size (1rem at normal scale) instead of a TYPE size. */
export function unsizedText(list) {
  return list.filter((t) => t.size === '1rem').map((t) => `default body size: "${t.text}"`);
}
