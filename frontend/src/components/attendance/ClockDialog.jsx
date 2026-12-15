/*
 * Clock in / clock out:
 *   1. Where: on one of the office networks HR registered, or a precise GPS
 *      position inside an approved location. A computer only knows its place to
 *      tens of kilometres, so without the office network it is refused here,
 *      before the camera opens.
 *   2. Live check: the person turns their head left and right. A printed photo
 *      or a picture held up on a phone cannot turn, so it never passes.
 *   3. The selfie, taken from the live camera once they face it again.
 * The server checks the place, the selfie and that the live check was done;
 * nothing is recorded if any of them fails. There is no file upload.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, DialogContent, IconButton, Stack, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import WifiIcon from '@mui/icons-material/WifiRounded';
import CameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import RetakeIcon from '@mui/icons-material/ReplayRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import BlockIcon from '@mui/icons-material/BlockRounded';
import { api } from '../../api/client.js';
import { bestPosition, nearestLocation, formatDistance, MAX_ACCURACY_M } from '../../utils/geo.js';
import { TYPE } from '../../theme/typeScale.js';

const btn = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, boxShadow: 'none', height: 42, px: 2.25, whiteSpace: 'nowrap' };
const MODEL_URL = `${import.meta.env.BASE_URL || '/'}models/face`;
const MIN_FACE_SHARE = 0.18; // the face must fill this much of the frame width
const LIVE_LIMIT_MS = 30000; // the head turns must be done within this time
// Where the nose sits between the outer eye corners: about 0.5 facing the camera.
export const TURNED_LOW = 0.32;
export const TURNED_HIGH = 0.68;
const FACING = [0.4, 0.6];

let faceApiPromise = null;
/** Loads the face detector and the face-points model once (they are large, so only when the camera opens). */
export function loadFaceApi() {
  if (!faceApiPromise) {
    faceApiPromise = import('@vladmandic/face-api').then(async (faceapi) => {
      await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL), faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL)]);
      return faceapi;
    }).catch((e) => { faceApiPromise = null; throw e; });
  }
  return faceApiPromise;
}

/** What the camera sees: one usable face, or why not. */
export function judgeFaces(faces, frameWidth) {
  if (!faces.length) return { ok: false, hint: 'No face found. Look at the camera.' };
  if (faces.length > 1) return { ok: false, hint: 'Only you should be in the photo.' };
  const f = faces[0];
  if (frameWidth && f.box.width / frameWidth < MIN_FACE_SHARE) return { ok: false, hint: 'Move closer to the camera.' };
  return { ok: true, hint: 'Face found. Hold still and take the selfie.', score: f.score };
}

/**
 * Which way the head is turned, from the 68 face points: the nose tip (30)
 * between the outer eye corners (36, 45). LEFT/RIGHT are the person's own left
 * and right; the camera frame is not mirrored, so turning left moves the nose
 * towards the frame's right. A flat photo keeps the nose in the middle.
 */
export function headTurn(points) {
  const nose = points?.[30]; const a = points?.[36]; const b = points?.[45];
  if (!nose || !a || !b) return { ratio: null, side: null };
  const span = b.x - a.x;
  if (Math.abs(span) < 1) return { ratio: null, side: null };
  const ratio = (nose.x - a.x) / span;
  const side = ratio >= TURNED_HIGH ? 'LEFT' : ratio <= TURNED_LOW ? 'RIGHT' : ratio >= FACING[0] && ratio <= FACING[1] ? 'FRONT' : null;
  return { ratio, side };
}

const STEP_TEXT = { LEFT: 'Turn your head slowly to your left', RIGHT: 'Turn your head slowly to your right' };
const shuffled = () => (Math.random() < 0.5 ? ['LEFT', 'RIGHT'] : ['RIGHT', 'LEFT']);

/** Where the person is, from the office network or the best GPS reading. */
async function findPlace() {
  const { data } = await api.get('/attendance/locations/mine');
  const locations = data?.data || [];
  if (data?.network) {
    // On the office network: the place is known; the GPS is only recorded, so it is fetched in the background.
    return { place: { network: true, inside: true, location: { id: data.network.locationId, name: data.network.locationName } } };
  }
  if (!locations.length) return { problem: 'HR has not set up an attendance location yet, so attendance cannot be recorded. Contact HR.' };
  const pos = await bestPosition();
  if (pos.accuracy > MAX_ACCURACY_M) {
    return {
      pos,
      problem: pos.accuracy > 2000
        ? `This device only knows your location roughly (±${formatDistance(pos.accuracy)}). Computers have no GPS: use the mobile app, or ask HR to add this office's network to the attendance location.`
        : `Your location is not precise enough (±${Math.round(pos.accuracy)} m). Turn on precise location or move to an open area and try again.`,
    };
  }
  const best = nearestLocation(locations, pos.lat, pos.lng);
  if (!best?.inside) {
    return { pos, place: best, problem: `You are ${formatDistance(best.distance)} from ${best.location.name}. Clock in and out only from an approved location (within ${best.location.radiusMeters} m).` };
  }
  return { pos, place: best };
}

export default function ClockDialog({ open, type, onClose, onDone }) {
  const title = type === 'CLOCK_OUT' ? 'Clock Out' : 'Clock In';
  const [step, setStep] = useState('locating'); // locating | blocked | camera | review | sending
  const [position, setPosition] = useState(null);
  const [place, setPlace] = useState(null);
  const [problem, setProblem] = useState('');
  const [face, setFace] = useState({ ok: false, hint: 'Starting the camera…' });
  const [live, setLive] = useState({ order: shuffled(), done: [], startedAt: 0 });
  const [shot, setShot] = useState(null); // { blob, url, score, liveness }
  const video = useRef(null);
  const stream = useRef(null);
  const timer = useRef(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  const passed = live.done.length === 2;
  const nextStep = live.order.find((s) => !live.done.includes(s));

  const stopCamera = useCallback(() => {
    clearInterval(timer.current); timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const locate = useCallback(async () => {
    setStep('locating'); setProblem(''); setPlace(null);
    try {
      const found = await findPlace();
      setPosition(found.pos || null);
      setPlace(found.place || null);
      if (found.problem) { setProblem(found.problem); setStep('blocked'); return; }
      if (found.place?.network) bestPosition({ maxWait: 4000 }).then(setPosition).catch(() => {});
      setStep('camera');
    } catch (e) {
      setProblem(e.response?.data?.message || e.message || 'Your location could not be found.');
      setStep('blocked');
    }
  }, []);

  const startCamera = useCallback(async () => {
    setFace({ ok: false, hint: 'Starting the camera…' });
    setLive({ order: shuffled(), done: [], startedAt: Date.now() });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera.');
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      if (video.current) {
        video.current.srcObject = stream.current;
        try { await video.current.play(); } catch { /* autoplay starts it */ }
      }
      const faceapi = await loadFaceApi();
      const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 });
      timer.current = setInterval(async () => {
        const v = video.current;
        if (!v || v.readyState < 2) return;
        try {
          const found = await faceapi.detectAllFaces(v, options).withFaceLandmarks(true);
          const verdict = judgeFaces(found.map((f) => f.detection), v.videoWidth);
          const cur = liveRef.current;
          if (cur.done.length < 2 && Date.now() - cur.startedAt > LIVE_LIMIT_MS) {
            // Too slow: start the live check again, in a new order.
            setLive({ order: shuffled(), done: [], startedAt: Date.now() });
            setFace({ ok: false, hint: 'That took too long. Let’s start again.' });
            return;
          }
          if (!verdict.ok) { setFace(verdict); return; }
          const { side } = headTurn(found[0].landmarks.positions);
          if (cur.done.length < 2) {
            // Either way counts first; the live check needs both.
            if ((side === 'LEFT' || side === 'RIGHT') && !cur.done.includes(side)) setLive((l) => ({ ...l, done: [...l.done, side] }));
            setFace({ ok: false, hint: '', score: verdict.score });
            return;
          }
          setFace(side === 'FRONT'
            ? { ok: true, hint: 'Live check passed. Look at the camera and take the selfie.', score: verdict.score }
            : { ok: false, hint: 'Now look straight at the camera.', score: verdict.score });
        } catch { /* next frame */ }
      }, 250);
    } catch (e) {
      stopCamera();
      setProblem(e?.name === 'NotAllowedError'
        ? 'The camera is blocked. Allow the camera for this site in your browser settings. Attendance is not recorded without a selfie.'
        : (e?.message || 'The camera could not be started.'));
      setStep('blocked');
    }
  }, [stopCamera]);

  useEffect(() => {
    if (!open) { stopCamera(); return undefined; }
    setShot(null); locate();
    return stopCamera;
  }, [open, locate, stopCamera]);
  useEffect(() => { if (open && step === 'camera') startCamera(); else if (step !== 'camera') stopCamera(); }, [open, step, startCamera, stopCamera]);
  useEffect(() => () => { if (shot?.url) URL.revokeObjectURL(shot.url); }, [shot]);

  const capture = async () => {
    const v = video.current;
    if (!v || !face.ok || !passed) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth || 640; canvas.height = v.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width, 0); ctx.scale(-1, 1); // keep the mirror view the person saw
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    // Check the still photo too: the face must be in the picture that is sent.
    let check = face;
    try { const faceapi = await loadFaceApi(); check = judgeFaces(await faceapi.detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })), canvas.width); } catch { /* keep the live result */ }
    if (!check.ok) { setFace(check); return; }
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob) { setFace({ ok: false, hint: 'The photo could not be taken. Try again.' }); return; }
    const liveness = { passed: true, steps: live.done, method: 'HEAD_TURN', ms: Date.now() - live.startedAt };
    setShot({ blob, url: URL.createObjectURL(blob), score: check.score, liveness });
    setStep('review');
  };

  const send = async () => {
    setStep('sending'); setProblem('');
    try {
      // A fresh position at the moment of sending (kept from before if it does not come quickly).
      const pos = await bestPosition({ maxWait: place?.network ? 3000 : 6000 }).catch(() => position);
      const fd = new FormData();
      fd.append('type', type);
      fd.append('source', 'WEB');
      if (pos) {
        fd.append('gpsLat', String(pos.lat));
        fd.append('gpsLng', String(pos.lng));
        if (pos.accuracy != null) fd.append('gpsAccuracy', String(Math.round(pos.accuracy)));
      }
      if (shot.score != null) fd.append('faceScore', String(Math.round(shot.score * 100) / 100));
      fd.append('liveness', JSON.stringify(shot.liveness));
      fd.append('selfie', shot.blob, 'selfie.jpg');
      const r = await api.post('/attendance/punch', fd, { _silent: true });
      stopCamera();
      onDone(r.data?.data);
    } catch (e) {
      setProblem(e.response?.data?.message || 'Attendance was not recorded. Try again.');
      setStep('review');
    }
  };

  const ring = passed ? (face.ok ? '#16a34a' : '#f59e0b') : '#6366f1';
  const where = (() => {
    if (step === 'locating') return 'Checking your location…';
    if (!place?.inside) return 'Not at an approved location';
    if (place.network) return `At ${place.location.name} · office network`;
    return `At ${place.location.name} · ${formatDistance(place.distance)} away${position?.accuracy ? ` (±${Math.round(position.accuracy)} m)` : ''}`;
  })();
  const liveHint = !face.ok && face.hint ? face.hint : null;

  return (
    <Dialog open={open} onClose={step === 'sending' ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 3, pt: 2.5 }}>
        <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><CameraIcon sx={{ fontSize: 22 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 900 }}>{title}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>A live selfie and your location are needed to record attendance.</Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={step === 'sending'}><CloseIcon /></IconButton>
      </Stack>
      <DialogContent>
        {/* Location */}
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.5, mb: 2, borderRadius: '12px', bgcolor: (t) => alpha(place?.inside ? t.palette.success.main : step === 'blocked' ? t.palette.error.main : t.palette.text.primary, 0.06) }}>
          {step === 'locating' ? <CircularProgress size={20} /> : place?.network ? <WifiIcon color="success" /> : place?.inside ? <PlaceIcon color="success" /> : <BlockIcon color="error" />}
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }} data-testid="clock-location">{where}</Typography>
        </Stack>

        {problem && <Alert severity="error" sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>{problem}</Alert>}

        {(step === 'camera' || step === 'review' || step === 'sending') && (
          <Box sx={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', bgcolor: '#0f172a', aspectRatio: '4 / 3', '& > video, & > img': { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' } }}>
            {step === 'camera' ? (
              <>
                <Box component="video" ref={video} muted playsInline autoPlay data-testid="clock-video" sx={{ transform: 'scaleX(-1)' }} />
                <Box aria-hidden sx={{ position: 'absolute', left: '50%', top: '50%', width: '52%', height: '78%', transform: 'translate(-50%, -50%)', borderRadius: '50%', border: `3px dashed ${ring}`, transition: 'border-color .2s' }} />
                {!passed && nextStep && (
                  <Box sx={{ position: 'absolute', left: 12, right: 12, bottom: 12, p: 1.25, borderRadius: '12px', bgcolor: 'rgba(15,23,42,.72)', color: '#fff', textAlign: 'center' }}>
                    <Typography sx={{ fontSize: TYPE.body, fontWeight: 850 }} data-testid="live-step">
                      {live.done.length ? `Good. ${STEP_TEXT[nextStep].replace('Turn', 'Now turn')}` : STEP_TEXT[nextStep]}
                    </Typography>
                  </Box>
                )}
              </>
            ) : <Box component="img" src={shot?.url} alt="Your selfie" />}
            {step === 'sending' && <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', bgcolor: 'rgba(15,23,42,.45)' }}><CircularProgress sx={{ color: '#fff' }} /></Box>}
          </Box>
        )}
        {step === 'camera' && (
          <Stack spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
            <Stack direction="row" spacing={1} aria-label="Live check">
              {['LEFT', 'RIGHT'].map((s) => (
                <Box key={s} sx={{ px: 1.25, py: 0.4, borderRadius: 999, fontSize: TYPE.tiny, fontWeight: 800, color: live.done.includes(s) ? '#16a34a' : 'text.secondary', bgcolor: (t) => alpha(live.done.includes(s) ? '#16a34a' : t.palette.text.primary, 0.08) }}>
                  {live.done.includes(s) ? '✓ ' : ''}Turn {s.toLowerCase()}
                </Box>
              ))}
            </Stack>
            {(face.ok || liveHint) && (
              <Stack direction="row" spacing={1} alignItems="center">
                {face.ok ? <CheckIcon color="success" fontSize="small" /> : <CameraIcon color="action" fontSize="small" />}
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }} color={face.ok ? 'success.main' : 'text.secondary'} data-testid="face-hint">{face.ok ? face.hint : liveHint}</Typography>
              </Stack>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        {step === 'blocked' && <Button onClick={locate} sx={btn}>Try again</Button>}
        {step === 'camera' && <Button variant="contained" startIcon={<CameraIcon />} disabled={!face.ok || !passed} onClick={capture} sx={btn}>Take Selfie</Button>}
        {(step === 'review' || step === 'sending') && (
          <>
            <Button startIcon={<RetakeIcon />} onClick={() => { setProblem(''); setShot(null); setStep('camera'); }} disabled={step === 'sending'} sx={btn}>Retake</Button>
            <Button variant="contained" onClick={send} disabled={step === 'sending'} sx={btn}>{step === 'sending' ? 'Recording…' : `Confirm ${title}`}</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
