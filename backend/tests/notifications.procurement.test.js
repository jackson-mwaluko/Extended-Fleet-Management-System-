import { describe, expect, it, vi } from 'vitest';

// Procurement notices reach every department (retest gap 1: a Compliance requester got none).
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { notificationModule, isNotificationVisible } = await import('../src/services/notificationVisibility.service.js');
const { toNotificationType } = await import('../src/services/notification.service.js');

const complianceOnly = { fleet: false, compliance: true, workshop: false, sheq: false, ict: false, governance: true };

describe('procurement notices', () => {
  it('are not tied to a module: a department sees its own request whatever its focus', () => {
    for (const link of ['/procurement/requests?open=pr1', '/stores/purchasing', '/stores/receipts', '/approvals', '/finance/supplier-obligations']) {
      expect(notificationModule({ type: 'PROCUREMENT', link })).toBeNull();
      expect(isNotificationVisible({ type: toNotificationType('PROCUREMENT'), link }, complianceOnly)).toBe(true);
    }
  });

  it('stay visible even if stored with the old Fleet type', () => {
    expect(isNotificationVisible({ type: 'FLEET', link: '/procurement/requests?open=pr1' }, complianceOnly)).toBe(true);
    expect(isNotificationVisible({ type: 'FLEET', link: '/approvals' }, complianceOnly)).toBe(true);
  });

  it('keep module rules for module pages', () => {
    expect(notificationModule({ type: 'PROCUREMENT', link: '/ict/purchasing' })).toBe('ict');
    expect(isNotificationVisible({ type: 'FLEET', link: '/fleet/trips' }, complianceOnly)).toBe(false);
    expect(toNotificationType('PROCUREMENT')).toBe('SYSTEM');
  });
});
