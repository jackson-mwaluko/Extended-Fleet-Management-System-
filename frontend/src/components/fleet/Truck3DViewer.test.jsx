import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
// jsdom has no PointerEvent; a MouseEvent carries the same coordinates.
if (!window.PointerEvent) window.PointerEvent = window.MouseEvent;
const paint = vi.hoisted(() => vi.fn(async () => 6));
vi.mock('./truckPlates.js', async (original) => ({ ...(await original()), paintTruckPlates: paint }));
const { default: Truck3DViewer, TRUCK_MODEL, VIEWS, CLOSE_UPS } = await import('./Truck3DViewer.jsx');

const wrap = (props) => <ThemeProvider theme={buildTheme('light')}><Truck3DViewer truckNumber="T101EPN" {...props} /></ThemeProvider>;
const show = (props) => render(wrap(props));
const load = async () => { await act(async () => { document.querySelector('model-viewer').dispatchEvent(new Event('load')); }); };

describe('the 3D truck', () => {
  it('loads the compressed fleet truck and paints the numbers once it is in', async () => {
    const { rerender } = show({ trailerNumber: undefined });
    const viewer = document.querySelector('model-viewer');
    expect(viewer.getAttribute('src')).toBe(TRUCK_MODEL);
    expect(TRUCK_MODEL).toMatch(/fleet-truck\.glb$/);
    expect(screen.getByText('Loading the 3D truck…')).toBeInTheDocument();
    expect(paint).not.toHaveBeenCalled();

    await load();
    expect(paint).toHaveBeenLastCalledWith(viewer, { truck: 'T101EPN', trailer: undefined });

    // The trailer arrives a moment later: painted again, and offered as a plate.
    await act(async () => { rerender(wrap({ trailerNumber: 'T795EPU' })); });
    expect(paint).toHaveBeenLastCalledWith(viewer, { truck: 'T101EPN', trailer: 'T795EPU' });
    expect(screen.getByRole('button', { name: 'Show the plate T 795 EPU' })).toBeInTheDocument();
  });

  it('does not let the mouse wheel zoom, and zooms on its buttons instead', async () => {
    show({});
    const viewer = document.querySelector('model-viewer');
    expect(viewer.hasAttribute('disable-zoom')).toBe(true);
    viewer.getCameraOrbit = () => ({ theta: 0.5, phi: 1.3, radius: 20 });
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(viewer.cameraOrbit).toBe('0.5rad 1.3rad 16m');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(viewer.cameraOrbit).toBe('0.5rad 1.3rad 25m');
  });

  it('flies to a plate when its number is clicked, and back out for a whole view', async () => {
    show({ trailerNumber: 'T795EPU' });
    await load();
    const viewer = document.querySelector('model-viewer');
    fireEvent.click(screen.getByRole('button', { name: 'Show the plate T 795 EPU' }));
    const plate = CLOSE_UPS.find((v) => v.key === 'TRAILER_PLATE');
    expect(viewer.cameraOrbit).toBe(plate.orbit);
    expect(viewer.cameraTarget).toBe(plate.target);
    fireEvent.click(screen.getByRole('button', { name: 'Left Side' }));
    expect(viewer.cameraOrbit).toBe(VIEWS.find((v) => v.key === 'LEFT').orbit);
    expect(viewer.cameraTarget).toBe('auto auto auto');
    expect(screen.getByRole('button', { name: 'Left Side' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('looks into the cab on Interior, and comes back out on Exterior', async () => {
    show({});
    await load();
    const viewer = document.querySelector('model-viewer');
    fireEvent.click(screen.getByRole('button', { name: 'Interior' }));
    expect(viewer.cameraOrbit).toBe(CLOSE_UPS.find((v) => v.key === 'INTERIOR').orbit);
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    expect(viewer.cameraOrbit).toBe(VIEWS[0].orbit);
  });

  it('marks the parts in trouble, in their colour, once the truck is in', async () => {
    show({ componentStates: { ENGINE: { status: 'WARNING' }, STEER_TYRE_LEFT: { status: 'CRITICAL' }, HEADLIGHT_LEFT: { status: 'GOOD' } } });
    expect(document.querySelector('[slot^="hotspot-"]')).toBeNull();
    await load();
    const slots = [...document.querySelectorAll('[slot^="hotspot-"]')].map((s) => s.getAttribute('slot')).sort();
    expect(slots).toEqual(['hotspot-ENGINE', 'hotspot-STEER_TYRE_LEFT']);
    expect(screen.getByRole('button', { name: 'Front Left Tyre: Critical' })).toBeInTheDocument();
  });

  it('picks the part that was clicked, but not when the truck was dragged', async () => {
    const pick = vi.fn();
    show({ onSelectComponent: pick });
    await load();
    const viewer = document.querySelector('model-viewer');
    viewer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 500 });
    viewer.materialFromPoint = () => ({ name: 'CMP:FUEL_TANK_LEFT:0' });

    fireEvent.pointerDown(viewer, { clientX: 100, clientY: 100 });
    fireEvent.click(viewer, { clientX: 160, clientY: 100 }); // a drag that turned the truck
    expect(pick).not.toHaveBeenCalled();

    fireEvent.pointerDown(viewer, { clientX: 100, clientY: 100 });
    fireEvent.click(viewer, { clientX: 101, clientY: 101 });
    expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'FUEL_TANK_LEFT', name: 'Fuel Tank Left' }));

    viewer.materialFromPoint = () => ({ name: '_vehicle_truc08' }); // the chassis: not a part
    fireEvent.pointerDown(viewer, { clientX: 100, clientY: 100 });
    fireEvent.click(viewer, { clientX: 100, clientY: 100 });
    expect(pick).toHaveBeenLastCalledWith(null);
  });

  it('draws another model from its own file, without the pictures, plates or interior it does not have', async () => {
    const rigid = {
      key: 'rigid', label: 'Rigid', src: 'models/rigid.glb', thumbs: null, plates: false, cameras: null,
      bounds: { min: [-1.2, 0, -4], max: [1.2, 3.4, 4] }, components: [], byCode: new Map(),
    };
    show({ twin: rigid, trailerNumber: 'T795EPU' });
    await load();
    const viewer = document.querySelector('model-viewer');
    expect(viewer.getAttribute('src')).toMatch(/models\/rigid\.glb$/);
    expect(viewer.getAttribute('camera-orbit')).toBe('32deg 76deg 10m');
    expect(screen.getByRole('button', { name: 'Front' }).querySelector('img')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show the plate/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Interior' })).toBeNull(); // hidden: no interior view
  });

  it('says so when the device cannot show it', async () => {
    show({});
    await act(async () => { document.querySelector('model-viewer').dispatchEvent(new Event('error')); });
    expect(screen.getByText('The 3D truck could not be shown.')).toBeInTheDocument();
  });
});

describe('why the 3D truck did not show', async () => {
  const { diagnoseModel } = await import('./Truck3DViewer.jsx');
  const res = (status, type) => async () => ({ ok: status < 400, status, headers: { get: () => type } });
  it('names the cause', async () => {
    expect(await diagnoseModel('/models/fleet-truck.glb', { hasWebGL: () => false, fetchImpl: res(200, 'model/gltf-binary') })).toMatch(/WebGL/);
    expect(await diagnoseModel('/models/fleet-truck.glb', { hasWebGL: () => true, fetchImpl: res(404, 'text/html') })).toMatch(/missing on the server \(404/);
    expect(await diagnoseModel('/models/fleet-truck.glb', { hasWebGL: () => true, fetchImpl: res(200, 'text/html; charset=utf-8') })).toMatch(/web page instead of the 3D model/);
    expect(await diagnoseModel('/x.glb', { hasWebGL: () => true, fetchImpl: async () => { throw new Error('offline'); } })).toMatch(/could not be downloaded/);
  });
});

describe('where the 3D truck comes from', async () => {
  const { modelUrl } = await import('./Truck3DViewer.jsx');
  it('uses the address set, "local" for the website copy, and Supabase when nothing is set', () => {
    expect(modelUrl('models/fleet-truck.glb', 'https://x.supabase.co/storage/v1/object/public/fleet-models/fleet-truck.glb'))
      .toBe('https://x.supabase.co/storage/v1/object/public/fleet-models/fleet-truck.glb');
    expect(modelUrl('models/fleet-truck.glb', 'local')).toBe('/models/fleet-truck.glb');
    // Nothing set (a build server without .env): still the Supabase copy.
    expect(modelUrl('models/fleet-truck.glb', undefined)).toMatch(/supabase\.co\/storage\/v1\/object\/public\/fleet-models\/fleet-truck\.glb$/);
  });
});
