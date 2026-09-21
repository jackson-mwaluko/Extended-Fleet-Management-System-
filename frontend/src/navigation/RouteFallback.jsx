import { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { useNavigationLoading } from './navigationController.jsx';
import { useDelayedLoading } from '../components/common/pageLoad.jsx';

/**
 * Suspense fallback while a lazy route chunk downloads. Fast, prefetched
 * navigations remain visually instant. On a slower connection a glass loader
 * appears after a short delay, with a truck travelling around the loading ring.
 */
export default function RouteFallback({ fullPage = false }) {
  const nav = useNavigationLoading();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    nav?.beginContent?.();
    return () => nav?.endContent?.();
  }, [nav]);

  useEffect(() => {
    const id = window.setTimeout(() => setPending(true), 180);
    return () => window.clearTimeout(id);
  }, []);

  const showPlaceholder = useDelayedLoading(pending, 0);

  if (!showPlaceholder) {
    return <Box aria-hidden sx={{ minHeight: fullPage ? '40vh' : 8 }} />;
  }

  return (
    <Box
      role="status"
      aria-live="polite"
      aria-busy="true"
      sx={{
        minHeight: fullPage ? '100vh' : { xs: '58vh', md: '64vh' },
        display: 'grid',
        placeItems: 'center',
        mx: { xs: -1, md: 0 },
        borderRadius: 4,
        background: (t) => t.palette.mode === 'light'
          ? 'linear-gradient(145deg, rgba(255,255,255,.54), rgba(238,242,255,.36))'
          : 'linear-gradient(145deg, rgba(15,23,42,.48), rgba(30,41,59,.30))',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
      }}
    >
      <Box className="fleet-route-loader">
        <Box className="fleet-route-loader__halo" />
        <Box className="fleet-route-loader__road" aria-hidden>
          <Box className="fleet-route-loader__orbit">
            <Box className="fleet-route-loader__truck">
              <svg viewBox="0 0 64 40" focusable="false">
                <path className="truck-body" d="M4 8h34v22H4z" />
                <path className="truck-cab" d="M38 15h11l9 9v6H38z" />
                <path className="truck-window" d="M42 18h6l5 6H42z" />
                <path className="truck-line" d="M8 13h18M8 18h14" />
                <circle className="truck-wheel" cx="16" cy="32" r="5" />
                <circle className="truck-wheel" cx="49" cy="32" r="5" />
              </svg>
            </Box>
          </Box>
          <Box className="fleet-route-loader__mark fleet-route-loader__mark--one" />
          <Box className="fleet-route-loader__mark fleet-route-loader__mark--two" />
          <Box className="fleet-route-loader__mark fleet-route-loader__mark--three" />
        </Box>
        <Typography className="fleet-route-loader__label" variant="body2" fontWeight={800}>
          Preparing your workspace
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Loading the latest fleet data…
        </Typography>
      </Box>
    </Box>
  );
}
