import { describe, it, expect } from 'vitest';
import { sortTraining, talkRole, meetingRole } from '../src/controllers/sheq/myScheduleController.js';

const now = new Date('2026-10-22T08:00:00Z');

describe('My SHEQ schedule helpers', () => {
  it('sorts upcoming sessions soonest first, then undated, then past newest first', () => {
    const rows = [
      { id: 'past-old', sessionAt: '2026-09-01T08:00:00Z' },
      { id: 'undated', sessionAt: null },
      { id: 'soon', sessionAt: '2026-10-23T08:00:00Z' },
      { id: 'later', sessionAt: '2026-11-01T08:00:00Z' },
      { id: 'past-new', sessionAt: '2026-10-20T08:00:00Z' },
    ];
    expect(sortTraining(rows, now).map((r) => r.id)).toEqual(['soon', 'later', 'undated', 'past-new', 'past-old']);
  });

  it('classifies my toolbox talk role', () => {
    const me = { userId: 'u1', employeeId: 'e1', driverId: 'd1' };
    expect(talkRole({ speakerUserIds: ['u1'], attendance: [] }, me)).toBe('SPEAKER');
    expect(talkRole({ conductedById: 'u1' }, me)).toBe('SPEAKER');
    expect(talkRole({ attendance: [{ driverId: 'd1', confirmedAt: null }] }, me)).toBe('INVITED');
    expect(talkRole({ attendance: [{ employeeId: 'e1', confirmedAt: '2026-10-01' }] }, me)).toBe('ATTENDED');
  });

  it('classifies my meeting role', () => {
    expect(meetingRole({ chairId: 'u1' }, 'u1')).toBe('CHAIR');
    expect(meetingRole({ secretaryId: 'u1' }, 'u1')).toBe('SECRETARY');
    expect(meetingRole({}, 'u1')).toBe('ATTENDEE');
  });
});
