import { useEffect, useRef, useState } from 'react';

/**
 * The rendered width of an element, kept up to date. Charts draw in real
 * pixels with it, so their text stays the same size however wide the card is,
 * instead of an SVG viewBox scaling everything up.
 */
export function useElementWidth(fallback = 480) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => { const w = el.getBoundingClientRect().width; if (w > 0) setWidth(Math.round(w)); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export default useElementWidth;
