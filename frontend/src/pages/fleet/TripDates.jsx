/*
 * Fleet → a trip's dates and legs: /fleet/trips/:id/timeline
 *
 * Where a delay alert lands. Left, the seven dates with the leg between each
 * pair, recordable by whoever may; right, each leg in detail with the refuels
 * made during it.
 */
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import EventNoteIcon from '@mui/icons-material/EventNoteOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import TripMilestones from '../../components/fleet/TripMilestones.jsx';
import TripTimeline from '../../components/fleet/TripTimeline.jsx';
import { pageSx, softCard } from './_ui.jsx';

export default function TripDates() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Re-read the legs after a date is recorded, so both sides agree.
  const [version, setVersion] = useState(0);
  return (
    <Box sx={pageSx}>
      <Deck label="Trip dates">
        <PageTitle icon={EventNoteIcon} title="Trip dates" lede="Each date of the journey, and the days each leg took against what the route allows.">
          <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => navigate(-1)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>Back</Button>
        </PageTitle>
        <Box sx={{ display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) minmax(0,1fr)' } }}>
          <Card sx={softCard}><CardContent sx={{ p: 2.25 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 850, mb: 1 }}>Dates</Typography>
            <TripMilestones tripId={id} onChanged={() => setVersion((v) => v + 1)} />
          </CardContent></Card>
          <Card sx={softCard}><CardContent sx={{ p: 2.25 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 850, mb: 1 }}>Legs in detail</Typography>
            <TripTimeline key={version} tripId={id} highlightStage={params.get('stage') || undefined} />
          </CardContent></Card>
        </Box>
      </Deck>
    </Box>
  );
}
