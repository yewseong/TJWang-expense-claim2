import { describe, expect, it } from 'vitest';
import type { PaymentVoucher } from '../types';
import { generateNextPVNumber } from './pvNumbering';

function makePV(overrides: Partial<PaymentVoucher> & { id: string; pvNo: string }): PaymentVoucher {
  return {
    companyId: overrides.companyId ?? 'comp-iwc',
    employeeId: 'user-emp',
    departmentId: 'dept-audit',
    claimIds: ['claim-1'],
    claimNos: ['CLM-2026-0001'],
    pvDate: '2026-11-10',
    paidDate: '2026-11-10',
    paymentMethod: 'IBG_DUITNOW',
    paymentReference: 'REF-001',
    payingBankAccount: 'Maybank 5012-0000-1111',
    totalAmount: 100,
    totalSst: 0,
    amountInWords: 'RINGGIT MALAYSIA ONE HUNDRED ONLY',
    status: overrides.status ?? 'ISSUED',
    preparedBy: { userId: 'u1', name: 'Emp', timestamp: '2026-11-10T00:00:00.000Z' },
    checkedBy: {
      userId: 'u2',
      name: 'Fin',
      timestamp: '2026-11-10T00:00:00.000Z',
      roleLabel: 'CFO Office',
    },
    approvedBy: { userId: 'u3', name: 'CFO', timestamp: '2026-11-10T00:00:00.000Z' },
    receivedBy: {
      userId: 'u1',
      name: 'Emp',
      staffNo: 'WG-001',
      timestamp: '2026-11-10T00:00:00.000Z',
    },
    payeeBankSnapshot: {
      bankName: 'Maybank',
      accountHolder: 'Emp',
      accountNo: '1234567890',
    },
    createdAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('generateNextPVNumber', () => {
  it('starts the first PV for IWC in 2026 at IWC-PV-2026-0001', () => {
    expect(generateNextPVNumber('IWC', 2026, 'comp-iwc', [])).toBe('IWC-PV-2026-0001');
  });

  it('maintains separate running sequences per company and per year', () => {
    const existing: PaymentVoucher[] = [
      makePV({ id: '1', companyId: 'comp-iwc', pvNo: 'IWC-PV-2025-0009' }),
      makePV({ id: '2', companyId: 'comp-iwc', pvNo: 'IWC-PV-2026-0001' }),
      makePV({ id: '3', companyId: 'comp-iwc', pvNo: 'IWC-PV-2026-0002' }),
      makePV({ id: '4', companyId: 'comp-was', pvNo: 'WAS-PV-2026-0001' }),
    ];

    expect(generateNextPVNumber('IWC', 2026, 'comp-iwc', existing)).toBe('IWC-PV-2026-0003');
    expect(generateNextPVNumber('WAS', 2026, 'comp-was', existing)).toBe('WAS-PV-2026-0002');
    expect(generateNextPVNumber('WPP', 2026, 'comp-wpp', existing)).toBe('WPP-PV-2026-0001');
    expect(generateNextPVNumber('IWC', 2027, 'comp-iwc', existing)).toBe('IWC-PV-2027-0001');
  });

  it('counts cancelled PVs so numbers are never reused', () => {
    const existing: PaymentVoucher[] = [
      makePV({ id: '1', companyId: 'comp-iwc', pvNo: 'IWC-PV-2026-0001', status: 'ISSUED' }),
      makePV({ id: '2', companyId: 'comp-iwc', pvNo: 'IWC-PV-2026-0002', status: 'CANCELLED' }),
    ];

    expect(generateNextPVNumber('IWC', 2026, 'comp-iwc', existing)).toBe('IWC-PV-2026-0003');
  });
});
