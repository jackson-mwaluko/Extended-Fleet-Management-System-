import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import BrandQr, { qrMatrix } from './BrandQr.jsx';

describe('branded QR code', () => {
  it('uses high error correction so the logo in the middle still scans', () => {
    const { n } = qrMatrix('https://fleet.example.com/api/public/app/android/apk');
    expect(n).toBeGreaterThanOrEqual(29);
  });
  it('draws the code as an image with its label', () => {
    render(<BrandQr value="https://x.example/apk" label="Download QR" />);
    const svg = screen.getByRole('img', { name: 'Download QR' });
    expect(svg.querySelectorAll('rect').length).toBeGreaterThan(50);
  });

  it('gives each QR its own colours when several are on one page', () => {
    render(<><BrandQr value="https://a.example" label="first" colours={{ a: '#16a34a', b: '#16a34a' }} /><BrandQr value="https://b.example" label="second" colours={{ a: '#dc2626', b: '#dc2626' }} /></>);
    const fillOf = (name) => screen.getByRole('img', { name }).querySelector('g').getAttribute('fill');
    expect(fillOf('first')).not.toBe(fillOf('second'));
    const stop = (name) => screen.getByRole('img', { name }).querySelector('stop').getAttribute('stop-color');
    expect(stop('first')).toBe('#16a34a');
    expect(stop('second')).toBe('#dc2626');
  });
});
