import { useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, MailCheck, ShieldCheck, UserPlus, LogIn } from 'lucide-react';
import type { Company, Department, PortalDatabase, User } from '../types';
import * as db from '../services/db';

interface AuthScreenProps {
  snapshot: PortalDatabase;
  onLogin: (user: User) => void;
  onDataChanged: () => void;
}

const MALAYSIAN_BANKS = [
  'Maybank',
  'CIMB Bank',
  'Public Bank',
  'RHB Bank',
  'Hong Leong Bank',
  'AmBank',
  'Bank Islam',
  'OCBC Bank',
  'UOB Malaysia',
  'HSBC Bank Malaysia',
  'Alliance Bank',
  'Affin Bank',
];

export function AuthScreen({ snapshot, onLogin, onDataChanged }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'verify' | 'pending'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // Sign-up fields
  const [suEmail, setSuEmail] = useState('');
  const [suPassword, setSuPassword] = useState('');
  const [suFullName, setSuFullName] = useState('');
  const [suIcStaffNo, setSuIcStaffNo] = useState('');
  const [suMobile, setSuMobile] = useState('');
  const [suCompanyId, setSuCompanyId] = useState(snapshot.companies[0]?.id || '');
  const [suDepartmentId, setSuDepartmentId] = useState(() => {
    const firstComp = snapshot.companies[0]?.id;
    return snapshot.departments.find((d) => d.companyId === firstComp)?.id || '';
  });
  const [suBankName, setSuBankName] = useState('Maybank');
  const [suBankHolder, setSuBankHolder] = useState('');
  const [suBankAccountNo, setSuBankAccountNo] = useState('');
  const [signupError, setSignupError] = useState('');
  const [pendingUserDraft, setPendingUserDraft] = useState<User | null>(null);

  const companyDepts: Department[] = snapshot.departments.filter(
    (d) => d.companyId === suCompanyId,
  );

  const handleCompanyChange = (newCompId: string) => {
    setSuCompanyId(newCompId);
    const firstDept = snapshot.departments.find((d) => d.companyId === newCompId);
    setSuDepartmentId(firstDept?.id || '');
  };

  const handleLoginSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanEmail = email.trim().toLowerCase();
    const user = snapshot.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user || user.password !== password) {
      setLoginError('Invalid email or password. Please check your credentials.');
      return;
    }
    if (user.status === 'PENDING_APPROVAL') {
      setLoginError(
        'Your account is awaiting Admin approval. You will be able to log in once approved.',
      );
      return;
    }
    if (user.status === 'DEACTIVATED' || user.status === 'REJECTED') {
      setLoginError('This account is not active. Please contact your Admin.');
      return;
    }
    onLogin(user);
  };

  const handleSignupNext = (e: FormEvent) => {
    e.preventDefault();
    setSignupError('');
    const cleanEmail = suEmail.trim().toLowerCase();

    if (!cleanEmail.includes('@')) {
      setSignupError('Please enter a valid work email address.');
      return;
    }
    const allowedDomains = snapshot.settings.allowedEmailDomains
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (allowedDomains.length > 0) {
      const domain = cleanEmail.split('@')[1] || '';
      if (!allowedDomains.includes(domain)) {
        setSignupError(
          `Only email addresses ending in ${allowedDomains.join(', ')} are allowed.`,
        );
        return;
      }
    }

    if (snapshot.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      setSignupError('An account with this email already exists.');
      return;
    }
    if (suPassword.length < 6) {
      setSignupError('Password must be at least 6 characters.');
      return;
    }
    if (!suFullName.trim() || !suIcStaffNo.trim() || !suMobile.trim()) {
      setSignupError('Please complete your full name, IC / Staff No., and mobile number.');
      return;
    }
    if (!suCompanyId || !suDepartmentId) {
      setSignupError('Please select your company and department.');
      return;
    }
    if (!suBankName.trim() || !suBankHolder.trim() || !suBankAccountNo.trim()) {
      setSignupError('Please complete your bank details for claim reimbursements.');
      return;
    }

    const draftUser: User = {
      id: db.uid('usr'),
      email: cleanEmail,
      password: suPassword,
      fullName: suFullName.trim(),
      icOrStaffNo: suIcStaffNo.trim(),
      mobile: suMobile.trim(),
      companyId: suCompanyId,
      departmentId: suDepartmentId,
      roles: ['EMPLOYEE'],
      status: 'PENDING_APPROVAL',
      emailVerified: false,
      bankName: suBankName.trim(),
      bankAccountHolder: suBankHolder.trim(),
      bankAccountNo: suBankAccountNo.trim(),
      bankDetailsStatus: 'VERIFIED',
      createdAt: new Date().toISOString(),
    };
    setPendingUserDraft(draftUser);
    setMode('verify');
  };

  const handleConfirmVerifyEmail = () => {
    if (!pendingUserDraft) return;
    const saved: User = { ...pendingUserDraft, emailVerified: true };
    db.saveUser(saved);
    db.appendAuditLog({
      userId: saved.id,
      userName: saved.fullName,
      action: 'SIGNUP_SUBMITTED',
      entityType: 'USER',
      entityId: saved.id,
      after: {
        email: saved.email,
        companyId: saved.companyId,
        departmentId: saved.departmentId,
        status: 'PENDING_APPROVAL',
      },
      comment: 'New staff sign-up verified email and submitted for Admin approval.',
    });

    const admins = db.getUsers().filter((u) => u.status === 'ACTIVE' && u.roles.includes('ADMIN'));
    for (const admin of admins) {
      db.addNotification({
        userId: admin.id,
        title: `New sign-up awaiting approval: ${saved.fullName}`,
        message: `${saved.fullName} (${saved.email}) registered and verified their email. Approve in Admin Settings.`,
        emailPreviewNote: `Email would be sent to ${admin.email}`,
        entityType: 'USER',
        entityId: saved.id,
      });
    }

    onDataChanged();
    setMode('pending');
  };

  const getCompany = (id: string): Company | undefined =>
    snapshot.companies.find((c) => c.id === id);
  const getDeptName = (id: string): string =>
    snapshot.departments.find((d) => d.id === id)?.name || '';

  // Organize seeded active users by role for the Demo Login panel
  const activeUsers = snapshot.users.filter((u) => u.status === 'ACTIVE');
  const demoGroups: Array<{ label: string; users: User[] }> = [
    {
      label: 'Executive & Finance (All Companies)',
      users: activeUsers.filter(
        (u) => u.roles.includes('GROUP_CFO') || u.roles.includes('CFO_OFFICE'),
      ),
    },
    {
      label: 'Company Heads (2nd Approver ≥ RM 2,000)',
      users: activeUsers.filter((u) => u.roles.includes('COMPANY_HEAD')),
    },
    {
      label: 'Heads of Department (1st Approver)',
      users: activeUsers.filter(
        (u) => u.roles.includes('HOD') && !u.roles.includes('COMPANY_HEAD'),
      ),
    },
    {
      label: 'Staff / Employees',
      users: activeUsers.filter(
        (u) => u.roles.length === 1 && u.roles[0] === 'EMPLOYEE',
      ),
    },
    {
      label: 'Portal Admin',
      users: activeUsers.filter((u) => u.roles.includes('ADMIN')),
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-4 sm:px-8 py-4">
        <div className="mx-auto max-w-6xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded bg-teal-900 text-white flex items-center justify-center font-mono text-sm font-semibold">
              WG
            </div>
            <div>
              <div className="text-base font-bold text-slate-900 tracking-tight">
                Wang Group Staff Claims Portal
              </div>
              <div className="text-xs text-slate-500">
                Out-of-Pocket Expense Claims &amp; Payment Vouchers · Johor Bahru
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setLoginError('');
              }}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-teal-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setSignupError('');
              }}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'signup' || mode === 'verify' || mode === 'pending'
                  ? 'bg-teal-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Staff sign-up
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-8 py-8">
        {mode === 'login' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Email + Password Login */}
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2 mb-1">
                <LogIn className="h-5 w-5 text-teal-800" />
                <h1 className="text-xl font-bold text-slate-900">Sign in to Portal</h1>
              </div>
              <p className="text-sm text-slate-600 mb-6">
                Enter your work email and password, or use the one-click Demo Login panel on the right.
              </p>

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Email address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@wanggroup.my"
                    className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password (demo: password123)"
                    className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
                  />
                </div>

                {loginError && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                    {loginError}
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full rounded-md bg-teal-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 transition-colors"
                >
                  Sign in
                </button>
              </form>

              <div className="mt-6 border-t border-slate-200 pt-4 text-sm text-slate-600 flex items-center justify-between">
                <span>New staff member?</span>
                <button
                  type="button"
                  onClick={() => setMode('signup')}
                  className="font-semibold text-teal-800 hover:underline"
                >
                  Register account
                </button>
              </div>
            </div>

            {/* Right: One-Click Demo Login Panel */}
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <h2 className="text-lg font-bold text-slate-900">
                  Demo Login — Switch User in One Click
                </h2>
                <span className="text-xs text-slate-500">
                  All demo passwords: <code className="font-mono text-slate-700">password123</code>
                </span>
              </div>
              <p className="text-sm text-slate-600 mb-5">
                Select any seeded role across ING WANG &amp; CO., WANG ACCOUNTING SERVICES, and WANG &amp; PARTNERS PLT to demonstrate the end-to-end workflow.
              </p>

              <div className="space-y-5">
                {demoGroups.map((group) => (
                  <div key={group.label}>
                    <div className="text-xs font-semibold text-slate-500 mb-2">
                      {group.label}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {group.users.map((u) => {
                        const comp = getCompany(u.companyId);
                        const dept = getDeptName(u.departmentId);
                        const primaryRole = u.roles.find((r) => r !== 'EMPLOYEE') || 'EMPLOYEE';
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => onLogin(u)}
                            className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left hover:border-teal-700 hover:bg-teal-50/40 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {u.fullName}
                              </div>
                              <div className="text-xs text-slate-500 truncate">
                                {comp?.pvPrefix} · {dept} · {primaryRole.replace(/_/g, ' ')}
                              </div>
                            </div>
                            <span className="text-xs font-medium text-teal-800 shrink-0">
                              Sign in
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {mode === 'signup' && (
          <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 mb-1">
              <UserPlus className="h-5 w-5 text-teal-800" />
              <h1 className="text-xl font-bold text-slate-900">Staff Account Registration</h1>
            </div>
            <p className="text-sm text-slate-600 mb-6">
              Register with your work details and reimbursement bank account. Your account requires email verification and Admin approval before first login.
            </p>

            <form onSubmit={handleSignupNext} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Work Email (Username) *
                  </label>
                  <input
                    type="email"
                    required
                    value={suEmail}
                    onChange={(e) => setSuEmail(e.target.value)}
                    placeholder="alex.lee@wanggroup.my"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Password *
                  </label>
                  <input
                    type="password"
                    required
                    value={suPassword}
                    onChange={(e) => setSuPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Full Name (as per IC) *
                  </label>
                  <input
                    type="text"
                    required
                    value={suFullName}
                    onChange={(e) => {
                      setSuFullName(e.target.value);
                      if (!suBankHolder) setSuBankHolder(e.target.value);
                    }}
                    placeholder="e.g. Alex Lee Wei Ming"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    IC / Staff No. *
                  </label>
                  <input
                    type="text"
                    required
                    value={suIcStaffNo}
                    onChange={(e) => setSuIcStaffNo(e.target.value)}
                    placeholder="e.g. IWC-0355 or 960101-01-5511"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={suMobile}
                    onChange={(e) => setSuMobile(e.target.value)}
                    placeholder="e.g. 012-710 8899"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-3">
                  <Building2 className="h-4 w-4 text-teal-800" />
                  Company &amp; Department
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Company *
                    </label>
                    <select
                      value={suCompanyId}
                      onChange={(e) => handleCompanyChange(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      {snapshot.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Department *
                    </label>
                    <select
                      value={suDepartmentId}
                      onChange={(e) => setSuDepartmentId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      {companyDepts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-3">
                  <ShieldCheck className="h-4 w-4 text-teal-800" />
                  Bank Details for Reimbursement
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Bank Name *
                    </label>
                    <select
                      value={suBankName}
                      onChange={(e) => setSuBankName(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      {MALAYSIAN_BANKS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Account Holder Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={suBankHolder}
                      onChange={(e) => setSuBankHolder(e.target.value)}
                      placeholder="Full name on bank account"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Bank Account No. *
                    </label>
                    <input
                      type="text"
                      required
                      value={suBankAccountNo}
                      onChange={(e) => setSuBankAccountNo(e.target.value)}
                      placeholder="Digits only"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>
              </div>

              {signupError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                  {signupError}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="text-sm text-slate-600 hover:text-slate-900"
                >
                  Back to sign in
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950"
                >
                  Continue to Email Verification
                </button>
              </div>
            </form>
          </div>
        )}

        {mode === 'verify' && pendingUserDraft && (
          <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-800">
              <MailCheck className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Verify your email address</h1>
            <p className="mt-2 text-sm text-slate-600">
              In production, a verification link would be emailed to{' '}
              <span className="font-semibold text-slate-900">{pendingUserDraft.email}</span>. For
              this clickable prototype, click below to simulate verifying your email.
            </p>
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setMode('signup')}
                className="w-full sm:w-auto rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Edit details
              </button>
              <button
                type="button"
                onClick={handleConfirmVerifyEmail}
                className="w-full sm:w-auto rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950"
              >
                Verify Email &amp; Submit for Approval
              </button>
            </div>
          </div>
        )}

        {mode === 'pending' && pendingUserDraft && (
          <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Registration Submitted</h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Your email <span className="font-semibold text-slate-900">{pendingUserDraft.email}</span>{' '}
              is verified. Your account status is now{' '}
              <span className="font-semibold text-amber-800">Pending Admin Approval</span>. You
              will be able to sign in once the Portal Admin approves your registration.
            </p>
            <div className="mt-6">
              <button
                type="button"
                onClick={() => {
                  setEmail(pendingUserDraft.email);
                  setPassword('');
                  setMode('login');
                }}
                className="rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950"
              >
                Return to Sign in
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
