import { beforeEach, describe, expect, it } from 'vitest';
import * as db from './db';
import { approveClaimStep, recordPaymentAndIssuePV } from './workflow';

function installMemoryStorage() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };

  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockLocalStorage },
    configurable: true,
    writable: true,
  });
}

describe('over-limit workflow & seed integration', () => {
  beforeEach(() => {
    installMemoryStorage();
    db.resetDemoData();
  });

  it('seeds PENDING_HOD, PENDING_CFO, and partially approved PAID claims with matching PV', () => {
    const snap = db.getDatabaseSnapshot();

    const clm010 = snap.claims.find((c) => c.id === 'clm-010');
    expect(clm010?.status).toBe('PENDING_HOD');
    expect(clm010?.totalAmount).toBe(402.5);
    expect(clm010?.approvedTotal).toBe(402.5);

    const clm007 = snap.claims.find((c) => c.id === 'clm-007');
    expect(clm007?.status).toBe('PENDING_CFO');
    expect(clm007?.totalAmount).toBe(422.5);
    expect(clm007?.approvedTotal).toBe(388);
    expect(clm007?.lines.find((l) => l.id === 'ln-007-2')?.approvedAmount).toBe(150);

    const clm001 = snap.claims.find((c) => c.id === 'clm-001');
    const pv001 = snap.paymentVouchers.find((p) => p.id === 'pv-was-001');
    expect(clm001?.status).toBe('PAID');
    expect(clm001?.totalAmount).toBe(380);
    expect(clm001?.approvedTotal).toBe(250);
    expect(pv001?.totalAmount).toBe(250);
    expect(pv001?.amountInWords).toBe('RINGGIT MALAYSIA TWO HUNDRED AND FIFTY ONLY');
  });

  it('requires over-limit line decisions in approveClaimStep and logs audit + notification', () => {
    const hod = db.getUserById('usr-hod-iwc-audit')!;

    expect(() => approveClaimStep('clm-010', hod, 'Looks fine')).toThrow(/decision/i);

    const updated = approveClaimStep('clm-010', hod, 'Capping lunch line', {
      'ln-010-4': {
        option: 'LIMIT',
        reason: 'Meals policy cap RM 150.00',
      },
    });

    expect(updated.status).toBe('FINANCE_CHECK');
    // 28 + 44.50 + 120 + 150 = 342.50 (claimed 402.50)
    expect(updated.totalAmount).toBe(402.5);
    expect(updated.approvedTotal).toBe(342.5);

    const line4 = updated.lines.find((l) => l.id === 'ln-010-4');
    expect(line4?.approvedAmount).toBe(150);
    expect(line4?.amountDecisions).toHaveLength(1);
    expect(line4?.amountDecisions[0].option).toBe('LIMIT');

    const logs = db
      .getAuditLogs()
      .filter((l) => l.entityType === 'CLAIM' && l.entityId === 'clm-010');
    expect(logs.some((l) => l.action === 'LINE_AMOUNT_DECIDED')).toBe(true);

    const empNotifs = db.getNotificationsForUser('usr-emp-iwc-1');
    expect(
      empNotifs.some(
        (n) =>
          n.entityId === 'clm-010' &&
          n.message.includes('RM 150.00') &&
          n.message.includes('RM 210.00'),
      ),
    ).toBe(true);
  });

  it('blocks approval when all lines are disallowed and pays approvedTotal on PV issuance', () => {
    const cfo = db.getUserById('usr-cfo')!;
    const cfoOffice = db.getUserById('usr-cfo-off-1')!;

    // Single over-limit line claim cannot be approved if disallowed to RM 0
    const snap = db.getDatabaseSnapshot();
    const clm007 = snap.claims.find((c) => c.id === 'clm-007')!;
    const singleLineClaim = {
      ...clm007,
      id: 'clm-single-test',
      claimNo: 'CLM-TEST-999',
      lines: [clm007.lines[1]], // RM 184.50 over-limit meals line
      totalAmount: 184.5,
      approvedTotal: 184.5,
    };
    db.saveClaim(singleLineClaim);

    expect(() =>
      approveClaimStep('clm-single-test', cfo, 'No', {
        'ln-007-2': { option: 'DISALLOW', reason: 'Personal meal' },
      }),
    ).toThrow(/reject/i);

    // Approve clm-007 with custom RM 165.00 (total becomes 28 + 165 + 210 = 403.00) and issue PV
    const approved = approveClaimStep('clm-007', cfo, 'Approved partial meals', {
      'ln-007-2': {
        option: 'CUSTOM',
        customAmount: 165,
        reason: 'Allow RM 165 for 8 staff',
      },
    });
    expect(approved.status).toBe('APPROVED');
    expect(approved.approvedTotal).toBe(403);

    const pv = recordPaymentAndIssuePV({
      claimIds: ['clm-007'],
      actor: cfoOffice,
      paidDate: '2026-12-06',
      paymentMethod: 'IBG_DUITNOW',
      paymentReference: 'MBB-TEST-001',
      payingBankAccount: 'Maybank 5010-1122-3344',
    });

    expect(pv.totalAmount).toBe(403);
    expect(pv.amountInWords).toBe('RINGGIT MALAYSIA FOUR HUNDRED AND THREE ONLY');
  });
});
