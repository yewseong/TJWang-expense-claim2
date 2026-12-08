import { useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  Clock,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import type { OrgOptions, User } from '../types';
import * as db from '../services/db';
import {
  formatFirebaseAuthError,
  reloadAuthUser,
  resendVerificationEmail,
  sendResetEmail,
  signInWithEmail,
  signOutClient,
  signUpWithEmail,
} from '../services/firebaseClient';
import { InstallAppBanner } from './PwaBanners';

interface AuthScreenProps {
  authState: {
    signedIn: boolean;
    email: string;
    emailVerified: boolean;
    user: User | null;
  };
  databaseError?: string | null;
  onAuthRefresh: () => Promise<void>;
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

export function AuthScreen({ authState, databaseError, onAuthRefresh }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [orgOptions, setOrgOptions] = useState<OrgOptions | null>(null);
  const [orgLoadError, setOrgLoadError] = useState('');

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);

  // Forgot password state
  const [resetEmail, setResetEmail] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');

  // Sign-up fields
  const [suEmail, setSuEmail] = useState('');
  const [suPassword, setSuPassword] = useState('');
  const [suFullName, setSuFullName] = useState('');
  const [suIcStaffNo, setSuIcStaffNo] = useState('');
  const [suMobile, setSuMobile] = useState('');
  const [suCompanyId, setSuCompanyId] = useState('');
  const [suDepartmentId, setSuDepartmentId] = useState('');
  const [suBankName, setSuBankName] = useState('Maybank');
  const [suBankHolder, setSuBankHolder] = useState('');
  const [suBankAccountNo, setSuBankAccountNo] = useState('');
  const [signupError, setSignupError] = useState('');

  // Post-auth verification / status screen feedback
  const [gateNotice, setGateNotice] = useState('');
  const [gateError, setGateError] = useState('');

  useEffect(() => {
    let active = true;
    db.getOrgOptions()
      .then((opts) => {
        if (!active) return;
        setOrgOptions(opts);
        const firstComp = opts.companies[0]?.id || '';
        setSuCompanyId((prev) => prev || firstComp);
        setSuDepartmentId((prev) => {
          if (prev) return prev;
          return opts.departments.find((d) => d.companyId === firstComp)?.id || '';
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        setOrgLoadError((err as Error)?.message || 'Unable to load company list.');
      });
    return () => {
      active = false;
    };
  }, []);

  const companies = orgOptions?.companies || [];
  const departments = orgOptions?.departments || [];
  const companyDepts = departments.filter((d) => d.companyId === suCompanyId);

  const handleCompanyChange = (newCompId: string) => {
    setSuCompanyId(newCompId);
    const firstDept = departments.find((d) => d.companyId === newCompId);
    setSuDepartmentId(firstDept?.id || '');
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setBusy(true);
    try {
      await signInWithEmail(email.trim().toLowerCase(), password);
      await onAuthRefresh();
    } catch (err: unknown) {
      setLoginError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setResetError('');
    setResetMessage('');
    const target = resetEmail.trim();
    if (!target) {
      setResetError('Please enter your work email address.');
      return;
    }
    setBusy(true);
    try {
      await sendResetEmail(target);
      setResetMessage(
        'If an account exists for that email address, a password reset link has been sent.',
      );
    } catch (err: unknown) {
      setResetError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSignupError('');
    const cleanEmail = (authState.signedIn ? authState.email : suEmail).trim().toLowerCase();

    if (!cleanEmail.includes('@')) {
      setSignupError('Please enter a valid work email address.');
      return;
    }

    const allowedDomains = (orgOptions?.allowedEmailDomains || [])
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

    if (!authState.signedIn && suPassword.length < 6) {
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

    setBusy(true);
    try {
      if (!authState.signedIn) {
        await signUpWithEmail(cleanEmail, suPassword);
      }
      await db.submitSignup({
        fullName: suFullName.trim(),
        icOrStaffNo: suIcStaffNo.trim(),
        mobile: suMobile.trim(),
        companyId: suCompanyId,
        departmentId: suDepartmentId,
        bankName: suBankName.trim(),
        bankAccountHolder: suBankHolder.trim(),
        bankAccountNo: suBankAccountNo.trim(),
      });
      await onAuthRefresh();
    } catch (err: unknown) {
      setSignupError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setGateError('');
    setGateNotice('');
    setBusy(true);
    try {
      await resendVerificationEmail();
      setGateNotice(
        `Verification link re-sent to ${authState.email}. Please check your inbox and spam folder.`,
      );
    } catch (err: unknown) {
      setGateError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStatus = async () => {
    setGateError('');
    setGateNotice('');
    setBusy(true);
    try {
      await reloadAuthUser();
      await onAuthRefresh();
      setGateNotice('Checked latest verification and account status.');
    } catch (err: unknown) {
      setGateError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutClient();
      await onAuthRefresh();
    } finally {
      setBusy(false);
    }
  };

  const renderSignedInGate = () => {
    if (!authState.user) {
      // Signed in to Firebase Auth, but profile document is not yet created
      return null;
    }

    if (!authState.emailVerified) {
      return (
        <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-800">
            <MailCheck className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Verify your email address</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            A verification email was sent to{' '}
            <span className="font-semibold text-slate-900">{authState.email}</span>. Click the
            link in that email, then tap <strong>I&apos;ve verified — check status</strong> below.
          </p>

          {gateNotice && (
            <div className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
              {gateNotice}
            </div>
          )}
          {gateError && (
            <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {gateError}
            </div>
          )}

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleResendVerification}
              className="w-full sm:w-auto rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Resend verification email
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckStatus}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              I&apos;ve verified — check status
            </button>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleSignOut}
            className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      );
    }

    if (authState.user.status === 'PENDING_APPROVAL') {
      return (
        <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-700">
            <Clock className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Account Pending Admin Approval</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Your email <span className="font-semibold text-slate-900">{authState.email}</span> is
            verified. Your registration is awaiting approval from your Portal Admin before you can
            submit or view claims.
          </p>

          {gateNotice && (
            <div className="mt-4 rounded-md border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
              {gateNotice}
            </div>
          )}

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckStatus}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Check approval status
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      );
    }

    if (authState.user.status === 'DEACTIVATED' || authState.user.status === 'REJECTED') {
      return (
        <div className="mx-auto max-w-lg rounded-lg border border-red-200 bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-700">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Account Not Active</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            The account <span className="font-semibold text-slate-900">{authState.email}</span> is
            currently {authState.user.status.toLowerCase()}. Please contact your Portal Admin.
          </p>
          <div className="mt-6">
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  const gateContent = authState.signedIn ? renderSignedInGate() : null;
  const needsProfileCompletion = authState.signedIn && !authState.user;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-4 sm:px-8 py-4">
        <div className="mx-auto max-w-5xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="https://tjwang.com.my/assets/TJW-Logo-50thAnniversary.png"
              alt="TJ Wang"
              referrerPolicy="no-referrer"
              className="h-10 sm:h-11 w-auto object-contain shrink-0"
            />
            <div>
              <div className="text-base font-bold text-slate-900 tracking-tight">
                TJ Wang
              </div>
              <div className="text-xs text-slate-500">
                Out-of-Pocket Expense Claims &amp; Payment Vouchers · Johor Bahru
              </div>
            </div>
          </div>

          {!authState.signedIn && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setLoginError('');
                }}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login' || mode === 'forgot'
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
                  mode === 'signup'
                    ? 'bg-teal-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Staff sign-up
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 sm:px-8 py-8 space-y-6">
        <InstallAppBanner />

        {(databaseError || orgLoadError) && (
          <div className="mx-auto max-w-2xl rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            {databaseError || orgLoadError}
          </div>
        )}

        {!authState.signedIn &&
          orgOptions &&
          orgOptions.hasAdmin === false &&
          orgOptions.bootstrapEmailConfigured === false && (
            <div className="mx-auto max-w-md rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              No administrator yet — set BOOTSTRAP_ADMIN_EMAIL in the server settings.
            </div>
          )}

        {gateContent}

        {!gateContent && (mode === 'login' && !needsProfileCompletion) && (
          <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 mb-1">
              <LogIn className="h-5 w-5 text-teal-800" />
              <h1 className="text-xl font-bold text-slate-900">Sign in to Portal</h1>
            </div>
            <p className="text-sm text-slate-600 mb-6">
              Sign in with your verified TJ Wang work email and password.
            </p>

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@wanggroup.my"
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-800/20"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-slate-800">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(email);
                      setResetError('');
                      setResetMessage('');
                      setMode('forgot');
                    }}
                    className="text-xs font-medium text-teal-800 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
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
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-teal-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 transition-colors disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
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
        )}

        {!gateContent && mode === 'forgot' && !needsProfileCompletion && (
          <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 mb-1">
              <KeyRound className="h-5 w-5 text-teal-800" />
              <h1 className="text-xl font-bold text-slate-900">Reset Password</h1>
            </div>
            <p className="text-sm text-slate-600 mb-6">
              Enter your work email and we will send a password reset link.
            </p>

            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="name@wanggroup.my"
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>

              {resetError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                  {resetError}
                </div>
              )}
              {resetMessage && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
                  {resetMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-teal-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Send Reset Link
              </button>
            </form>

            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={() => setMode('login')}
                className="text-sm font-medium text-teal-800 hover:underline"
              >
                Back to Sign in
              </button>
            </div>
          </div>
        )}

        {!gateContent && (mode === 'signup' || needsProfileCompletion) && (
          <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-teal-800" />
                <h1 className="text-xl font-bold text-slate-900">
                  {needsProfileCompletion
                    ? 'Complete Your Staff Profile'
                    : 'Staff Account Registration'}
                </h1>
              </div>
              {needsProfileCompletion && (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Sign out
                </button>
              )}
            </div>
            <p className="text-sm text-slate-600 mb-6">
              Register with your work details and reimbursement bank account. We will send a real
              verification email, and your Portal Admin must approve your account before first login.
            </p>

            <form onSubmit={handleSignupSubmit} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1">
                    Work Email (Username) *
                  </label>
                  <input
                    type="email"
                    required
                    disabled={needsProfileCompletion}
                    value={needsProfileCompletion ? authState.email : suEmail}
                    onChange={(e) => setSuEmail(e.target.value)}
                    placeholder="alex.lee@wanggroup.my"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                  {(orgOptions?.allowedEmailDomains?.length ?? 0) > 0 && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Allowed domains: {orgOptions!.allowedEmailDomains.join(', ')}
                    </p>
                  )}
                </div>

                {!needsProfileCompletion && (
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1">
                      Password *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={suPassword}
                      onChange={(e) => setSuPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}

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
                      {companies.map((c) => (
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
                {!needsProfileCompletion ? (
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="text-sm text-slate-600 hover:text-slate-900"
                  >
                    Back to sign in
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={busy || companies.length === 0}
                  className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {needsProfileCompletion ? 'Submit Profile for Approval' : 'Register & Send Verification Email'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
