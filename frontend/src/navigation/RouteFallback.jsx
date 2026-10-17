import { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import HubIcon from '@mui/icons-material/Hub';
import { useNavigationLoading } from './navigationController.jsx';
import { useDelayedLoading } from '../components/common/pageLoad.jsx';

/**
 * Suspense fallback while a lazy route chunk downloads. Fast, prefetched
 * navigations remain visually instant. On a slower connection a glass loader
 * appears after a short delay: the app's hub mark pulsing inside a spinning ring.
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
        <Box className="fleet-route-loader__stage" aria-hidden>
          <Box className="fleet-route-loader__halo" />
          <Box className="fleet-route-loader__ripple" />
          <Box className="fleet-route-loader__ripple fleet-route-loader__ripple--late" />
          <Box className="fleet-route-loader__arc" />
          <Box className="fleet-route-loader__orbit">
            <span /><span /><span />
          </Box>
          <Box className="fleet-route-loader__mark">
            <HubIcon className="fleet-route-loader__icon" />
            <Box className="fleet-route-loader__shine" />
          </Box>
        </Box>
        <Typography className="fleet-route-loader__label" variant="body2" fontWeight={800}>
          Preparing your workspace
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Loading the latest fleet data
          <span className="fleet-route-loader__dots"><span>.</span><span>.</span><span>.</span></span>
        </Typography>
        <Box className="fleet-route-loader__bar" aria-hidden><span /></Box>
      </Box>
    </Box>
  );
}
