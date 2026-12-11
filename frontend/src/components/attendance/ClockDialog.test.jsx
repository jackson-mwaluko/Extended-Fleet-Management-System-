import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ faces: [], ratio: 0.5, network: null, position: { latitude: -6.8005, longitude: 39.28, accuracy: 12 } }));

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async () => ({ data: { data: [{ id: 'loc1', name: 'Head Office', gpsLat: '-6.8', gpsLng: '39.28', radiusMeters: 200 }], network: state.network } })),
    post: vi.fn(async () => ({ data: { data: { location: { name: 'Head Office', distance: 56 } } } })),
  },
}));
// 68 face points: only the nose tip (30) and the outer eye corners (36, 45) matter.
const points = (ratio) => { const p = Array.from({ length: 68 }, () => ({ x: 150, y: 100 })); p[36] = { x: 100, y: 90 }; p[45] = { x: 200, y: 90 }; p[30] = { x: 100 + 100 * ratio, y: 120 }; return p; };
vi.mock('@vladmandic/face-api', () => ({
  nets: { tinyFaceDetector: { loadFromUri: vi.fn(async () => {}) }, faceLandmark68TinyNet: { loadFromUri: vi.fn(async () => {}) } },
  TinyFaceDetectorOptions: class {},
  detectAllFaces: vi.fn(() => {
    const found = Promise.resolve(state.faces);
    found.withFaceLandmarks = async () => state.faces.map((f) => ({ detection: f, landmarks: { positions: points(state.ratio) } }));
    return found;
  }),
}));

const { default: ClockDialog, judgeFaces, headTurn } = await import('./ClockDialog.jsx');
const { api } = await import('../../api/client.js');

const face = (width = 200, score = 0.93) => ({ score, box: { width } });
const stop = vi.fn();

beforeAll(() => {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { watchPosition: (ok) => { setTimeout(() => ok({ coords: state.position }), 0); return 1; }, clearWatch: () => {} },
  });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) } });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 480 });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  HTMLCanvasElement.prototype.getContext = () => ({ translate() {}, scale() {}, drawImage() {} });
  HTMLCanvasElement.prototype.toBlob = function toBlob(cb) { cb(new Blob(['jpeg'], { type: 'image/jpeg' })); };
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:selfie');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterAll(() => { delete HTMLMediaElement.prototype.play; });
beforeEach(() => { vi.clearAllMocks(); state.faces = []; state.ratio = 0.5; state.network = null; state.position = { latitude: -6.8005, longitude: 39.28, accuracy: 12 }; });

/** Turn the head both ways, then face the camera, and wait for the selfie button. */
async function passLiveCheck() {
  state.faces = [face()];
  const take = await screen.findByRole('button', { name: 'Take Selfie' });
  expect(take).toBeDisabled();
  state.ratio = 0.82;
  await waitFor(() => expect(screen.getByText('✓ Turn left')).toBeInTheDocument(), { timeout: 2000 });
  expect(take).toBeDisabled();
  state.ratio = 0.18;
  await waitFor(() => expect(screen.getByText('✓ Turn right')).toBeInTheDocument(), { timeout: 2000 });
  state.ratio = 0.5;
  await waitFor(() => expect(take).toBeEnabled(), { timeout: 2000 });
  return take;
}

const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><ClockDialog open type="CLOCK_IN" onClose={() => {}} onDone={() => {}} {...props} /></ThemeProvider>);

describe('what the camera sees', () => {
  it('wants exactly one face, close enough', () => {
    expect(judgeFaces([], 640).ok).toBe(false);
    expect(judgeFaces([face(), face()], 640).hint).toMatch(/Only you/);
    expect(judgeFaces([face(60)], 640).hint).toMatch(/closer/);
    expect(judgeFaces([face()], 640)).toMatchObject({ ok: true, score: 0.93 });
  });

  it('tells a head turned left or right from one facing the camera', () => {
    expect(headTurn(points(0.5)).side).toBe('FRONT');
    expect(headTurn(points(0.8)).side).toBe('LEFT');
    expect(headTurn(points(0.2)).side).toBe('RIGHT');
    expect(headTurn(points(0.35)).side).toBeNull();
    expect(headTurn([]).side).toBeNull();
  });
});

describe('clock in window', () => {
  it('takes a selfie only after the live head-turn check and sends it with the location', async () => {
    const onDone = vi.fn();
    show({ onDone });
    expect(await screen.findByText(/At Head Office · 56 m away/)).toBeInTheDocument();
    const take = await passLiveCheck();
    fireEvent.click(take);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm Clock In' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [url, fd] = api.post.mock.calls[0];
    expect(url).toBe('/attendance/punch');
    expect(fd.get('type')).toBe('CLOCK_IN');
    expect(fd.get('gpsLat')).toBe('-6.8005');
    expect(fd.get('selfie')).toBeInstanceOf(Blob);
    expect(JSON.parse(fd.get('liveness'))).toMatchObject({ passed: true, method: 'HEAD_TURN', steps: ['LEFT', 'RIGHT'] });
    expect(stop).toHaveBeenCalled(); // camera switched off
  });

  it('never passes a photo that cannot turn', async () => {
    state.faces = [face()]; // a face that stays facing the camera, like a printed photo
    show();
    const take = await screen.findByRole('button', { name: 'Take Selfie' });
    await new Promise((r) => setTimeout(r, 900));
    expect(take).toBeDisabled();
    expect(screen.getByTestId('live-step')).toHaveTextContent(/Turn your head slowly/);
  });

  it('refuses a rough computer location before the camera, unless on the office network', async () => {
    state.position = { latitude: -6.8, longitude: 39.28, accuracy: 50000 };
    const { unmount } = show();
    expect(await screen.findByText(/Computers have no GPS/, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    unmount();

    state.network = { locationId: 'loc1', locationName: 'Head Office' };
    show();
    expect(await screen.findByText('At Head Office · office network')).toBeInTheDocument();
    await screen.findByRole('button', { name: 'Take Selfie' });
  });

  it('will not take a selfie without a face', async () => {
    show();
    const take = await screen.findByRole('button', { name: 'Take Selfie' });
    await waitFor(() => expect(screen.getByTestId('face-hint')).toHaveTextContent(/No face found/), { timeout: 2000 });
    expect(take).toBeDisabled();
  });

  it('stops before the camera when outside the approved location', async () => {
    state.position = { latitude: -6.81, longitude: 39.28, accuracy: 10 };
    show();
    expect(await screen.findByText(/1\.1 km from Head Office/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take Selfie' })).not.toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when it refuses', async () => {
    api.post.mockRejectedValueOnce({ response: { data: { message: 'You are 300 m from Head Office.' } } });
    show();
    const take = await passLiveCheck();
    fireEvent.click(take);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm Clock In' }));
    expect(await screen.findByText('You are 300 m from Head Office.')).toBeInTheDocument();
  });
});
