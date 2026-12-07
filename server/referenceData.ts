import type {
  AppSettings,
  AuditLogEntry,
  Category,
  CategoryGLMapping,
  Company,
  Department,
  GLAccount,
} from '../src/types/index.ts';

export const DEFAULT_GL_TEMPLATE: Array<{ code: string; name: string; catId: string }> = [
  { code: '6100', name: 'Travel – Mileage', catId: 'cat-mileage' },
  { code: '6110', name: 'Travel – Tolls & Parking', catId: 'cat-tolls' },
  { code: '6120', name: 'Travel – Transport', catId: 'cat-transport' },
  { code: '6130', name: 'Travel – Airfare & Accommodation', catId: 'cat-airfare' },
  { code: '6200', name: 'Meals & Refreshments', catId: 'cat-meals' },
  { code: '6210', name: 'Entertainment', catId: 'cat-entertainment' },
  { code: '6300', name: 'Postage & Courier', catId: 'cat-postage' },
  { code: '6310', name: 'Printing & Stationery', catId: 'cat-stationery' },
  { code: '6320', name: 'Telephone & Internet', catId: 'cat-telco' },
  { code: '6400', name: 'Professional & Filing Fees', catId: 'cat-prof' },
  { code: '6500', name: 'Training & Subscriptions', catId: 'cat-training' },
  { code: '6600', name: 'Medical', catId: 'cat-medical' },
  { code: '6900', name: 'Miscellaneous', catId: 'cat-misc' },
];

export interface ReferenceDataBundle {
  companies: Company[];
  departments: Department[];
  categories: Category[];
  glAccounts: GLAccount[];
  categoryGlMappings: CategoryGLMapping[];
  settings: AppSettings;
  initAuditLog: AuditLogEntry;
}

export function buildReferenceData(nowIso: string = new Date().toISOString()): ReferenceDataBundle {
  const companies: Company[] = [
    {
      id: 'comp-iwc',
      name: 'ING WANG & CO.',
      registrationNo: 'To be provided',
      address: 'NO.23A, JALAN SULAM, TAMAN SENTOSA, 80150 JOHOR BAHRU, JOHOR.',
      phone: 'To be provided',
      email: 'To be provided',
      logo: '',
      pvPrefix: 'IWC',
      bankAccounts: [
        'Maybank Operating — 5012-3400-8811',
        'Public Bank Operating — 3188-4200-19',
      ],
    },
    {
      id: 'comp-was',
      name: 'WANG ACCOUNTING SERVICES',
      registrationNo: 'To be provided',
      address: 'NO.24A, JALAN SULAM, TAMAN SENTOSA, 80150 JOHOR BAHRU, JOHOR.',
      phone: 'To be provided',
      email: 'To be provided',
      logo: '',
      pvPrefix: 'WAS',
      bankAccounts: [
        'Public Bank Operating — 3188-7710-44',
        'CIMB Business — 8004-9122-05',
      ],
    },
    {
      id: 'comp-wpp',
      name: 'WANG & PARTNERS PLT',
      registrationNo: 'To be provided',
      address: 'ROOM 2 AND ROOM 3, NO.24, JALAN SULAM, TAMAN SENTOSA, 80150 JOHOR BAHRU, JOHOR.',
      phone: 'To be provided',
      email: 'To be provided',
      logo: '',
      pvPrefix: 'WPP',
      bankAccounts: [
        'Hong Leong Business — 2410-0088-512',
        'Maybank PLT Account — 5012-9910-3321',
      ],
    },
    {
      id: 'comp-co4',
      name: 'Company 4',
      registrationNo: 'To be provided',
      address: 'To be provided',
      phone: 'To be provided',
      email: 'To be provided',
      logo: '',
      pvPrefix: 'CO4',
      bankAccounts: ['Operating Bank Account — To be provided'],
    },
  ];

  const departments: Department[] = [
    { id: 'dept-iwc-audit', companyId: 'comp-iwc', name: 'Audit', hodUserId: null },
    { id: 'dept-iwc-tax', companyId: 'comp-iwc', name: 'Tax', hodUserId: null },
    { id: 'dept-iwc-admin', companyId: 'comp-iwc', name: 'Admin', hodUserId: null },
    { id: 'dept-was-acc', companyId: 'comp-was', name: 'Accounting', hodUserId: null },
    { id: 'dept-was-pay', companyId: 'comp-was', name: 'Payroll', hodUserId: null },
    { id: 'dept-wpp-tax', companyId: 'comp-wpp', name: 'Tax', hodUserId: null },
    { id: 'dept-wpp-cosec', companyId: 'comp-wpp', name: 'Company Secretarial', hodUserId: null },
    { id: 'dept-co4-admin', companyId: 'comp-co4', name: 'Admin', hodUserId: null },
  ];

  const categories: Category[] = [
    { id: 'cat-mileage', name: 'Travel – Mileage', isMileage: true, limitRM: null, active: true },
    { id: 'cat-tolls', name: 'Travel – Tolls & Parking', limitRM: null, active: true },
    { id: 'cat-transport', name: 'Travel – Transport', limitRM: 300, active: true },
    { id: 'cat-airfare', name: 'Travel – Airfare & Accommodation', limitRM: null, active: true },
    { id: 'cat-meals', name: 'Meals & Refreshments', limitRM: 150, active: true },
    { id: 'cat-entertainment', name: 'Entertainment', limitRM: 500, active: true },
    { id: 'cat-postage', name: 'Postage & Courier', limitRM: null, active: true },
    { id: 'cat-stationery', name: 'Printing & Stationery', limitRM: 250, active: true },
    { id: 'cat-telco', name: 'Telephone & Internet', limitRM: 200, active: true },
    { id: 'cat-prof', name: 'Professional & Filing Fees', limitRM: null, active: true },
    { id: 'cat-training', name: 'Training & Subscriptions', limitRM: null, active: true },
    { id: 'cat-medical', name: 'Medical', limitRM: 300, active: true },
    { id: 'cat-misc', name: 'Miscellaneous', limitRM: 200, active: true },
  ];

  const glAccounts: GLAccount[] = [];
  const categoryGlMappings: CategoryGLMapping[] = [];

  for (const comp of companies) {
    for (const tpl of DEFAULT_GL_TEMPLATE) {
      const glId = `gl-${comp.id}-${tpl.code}`;
      glAccounts.push({
        id: glId,
        companyId: comp.id,
        code: tpl.code,
        name: tpl.name,
        active: true,
      });
      categoryGlMappings.push({
        companyId: comp.id,
        categoryId: tpl.catId,
        glAccountId: glId,
      });
    }
  }

  const settings: AppSettings = {
    approvalThreshold: 2000,
    alternateFinalApproverId: '',
    reminderDays: 3,
    escalationDays: 7,
    maxReceiptAgeDays: 90,
    mileageRatePerKm: 0.6,
    allowedEmailDomains: [],
  };

  const initAuditLog: AuditLogEntry = {
    id: 'aud-init',
    timestamp: nowIso,
    userId: 'system',
    userName: 'System',
    action: 'REFERENCE_DATA_INITIALISED',
    entityType: 'SETTINGS',
    entityId: 'app',
    after: {
      companies: companies.length,
      departments: departments.length,
      categories: categories.length,
      glAccounts: glAccounts.length,
    },
    comment:
      'Initialised reference data: 4 companies, 8 departments, 13 expense categories, GL chart of accounts, and default portal settings.',
  };

  return {
    companies,
    departments,
    categories,
    glAccounts,
    categoryGlMappings,
    settings,
    initAuditLog,
  };
}
