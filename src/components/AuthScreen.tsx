import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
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
import { BrandLogo } from './BrandLogo';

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
      return null;
    }

    if (!authState.emailVerified) {
      return (
        <div className="apple-card mx-auto max-w-lg p-6 sm:p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-info-tint text-accent">
            <MailCheck className="h-6 w-6" />
          </div>
          <h1 className="type-title text-label">Verify your email address</h1>
          <p className="mt-2 text-[15px] text-label-secondary leading-relaxed">
            A verification email was sent to{' '}
            <span className="font-semibold text-label">{authState.email}</span>. Click the
            link in that email, then tap <strong>I&apos;ve verified — check status</strong> below.
          </p>

          {gateNotice && (
            <div className="mt-4 rounded-[12px] bg-success-tint px-4 py-3 text-[14px] text-success">
              {gateNotice}
            </div>
          )}
          {gateError && (
            <div className="mt-4 rounded-[12px] bg-danger-tint px-4 py-3 text-[14px] text-danger">
              {gateError}
            </div>
          )}

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleResendVerification}
              className="apple-btn-secondary w-full sm:w-auto"
            >
              Resend verification email
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckStatus}
              className="apple-btn-primary w-full sm:w-auto"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              I&apos;ve verified — check status
            </button>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleSignOut}
            className="mt-5 inline-flex items-center gap-1.5 text-[14px] font-medium text-accent hover:underline"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      );
    }

    if (authState.user.status === 'PENDING_APPROVAL') {
      return (
        <div className="apple-card mx-auto max-w-lg p-6 sm:p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-warning-tint text-warning">
            <Clock className="h-6 w-6" />
          </div>
          <h1 className="type-title text-label">Account Pending Admin Approval</h1>
          <p className="mt-2 text-[15px] text-label-secondary leading-relaxed">
            Your email <span className="font-semibold text-label">{authState.email}</span> is
            verified. Your registration is awaiting approval from your Portal Admin before you can
            submit or view claims.
          </p>

          {gateNotice && (
            <div className="mt-4 rounded-[12px] bg-info-tint px-4 py-3 text-[14px] text-accent">
              {gateNotice}
            </div>
          )}

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckStatus}
              className="apple-btn-primary w-full sm:w-auto"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Check approval status
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="apple-btn-secondary w-full sm:w-auto"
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
        <div className="apple-card mx-auto max-w-lg p-6 sm:p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-danger-tint text-danger">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="type-title text-label">Account Not Active</h1>
          <p className="mt-2 text-[15px] text-label-secondary leading-relaxed">
            The account <span className="font-semibold text-label">{authState.email}</span> is
            currently {authState.user.status.toLowerCase()}. Please contact your Portal Admin.
          </p>
          <div className="mt-6">
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="apple-btn-secondary"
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

  const pageHeading =
    needsProfileCompletion
      ? 'Complete your profile'
      : mode === 'signup'
        ? 'Create your account'
        : mode === 'forgot'
          ? 'Reset password'
          : 'Sign in';

  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <header className="frosted-bar border-b border-separator px-4 sm:px-8 py-3">
        <div className="mx-auto max-w-[1200px] flex items-center justify-between gap-4">
          <BrandLogo height={48} />

          {!authState.signedIn && (
            <button
              type="button"
              onClick={() => {
                if (mode === 'signup') {
                  setMode('login');
                  setLoginError('');
                } else {
                  setMode('signup');
                  setSignupError('');
                }
              }}
              className="text-[15px] font-medium text-accent hover:underline whitespace-nowrap shrink-0 min-h-[44px] inline-flex items-center px-2"
            >
              {mode === 'signup' ? 'Sign in' : 'Sign up'}
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 sm:px-8 py-8 sm:py-12 space-y-6">
        {(databaseError || orgLoadError) && (
          <div className="mx-auto max-w-[680px] rounded-[12px] bg-warning-tint px-4 py-3 text-[14px] text-warning flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <span>{databaseError || orgLoadError}</span>
          </div>
        )}

        {!authState.signedIn &&
          orgOptions &&
          orgOptions.hasAdmin === false &&
          orgOptions.bootstrapEmailConfigured === false && (
            <div className="mx-auto max-w-[440px] rounded-[12px] bg-warning-tint px-4 py-3 text-[14px] text-warning flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <span>No administrator yet — set BOOTSTRAP_ADMIN_EMAIL in the server settings.</span>
            </div>
          )}

        {!gateContent && (
          <div className="text-center max-w-[680px] mx-auto space-y-2 pb-2">
            <h1 className="type-large-title text-label">{pageHeading}</h1>
            <p className="type-callout">
              Out-of-Pocket Expense Claims &amp; Payment Vouchers · Johor Bahru
            </p>
          </div>
        )}

        {gateContent}

        {!gateContent && mode === 'login' && !needsProfileCompletion && (
          <div className="apple-card mx-auto max-w-[440px] p-5 sm:p-6">
            <p className="type-callout mb-5">
              Sign in with your verified TJ Wang work email and password.
            </p>

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-label mb-1.5">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@tjwang.com.my"
                  className="apple-input"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[14px] font-medium text-label">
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
                    className="text-[13px] font-medium text-accent hover:underline"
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
                  className="apple-input"
                />
              </div>

              {loginError && (
                <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[14px] text-danger">
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="apple-btn-primary w-full"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign in
              </button>
            </form>

            <div className="mt-6 border-t border-separator/60 pt-4 text-[14px] text-label-secondary flex flex-wrap items-center justify-between gap-2">
              <span>New staff member?</span>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className="font-medium text-accent hover:underline"
              >
                Register account
              </button>
            </div>
          </div>
        )}

        {!gateContent && mode === 'forgot' && !needsProfileCompletion && (
          <div className="apple-card mx-auto max-w-[440px] p-5 sm:p-6">
            <p className="type-callout mb-5">
              Enter your work email and we will send a password reset link.
            </p>

            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-label mb-1.5">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="name@tjwang.com.my"
                  className="apple-input"
                />
              </div>

              {resetError && (
                <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[14px] text-danger">
                  {resetError}
                </div>
              )}
              {resetMessage && (
                <div className="rounded-[12px] bg-success-tint px-4 py-3 text-[14px] text-success">
                  {resetMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="apple-btn-primary w-full"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Send Reset Link
              </button>
            </form>

            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={() => setMode('login')}
                className="text-[14px] font-medium text-accent hover:underline"
              >
                Back to Sign in
              </button>
            </div>
          </div>
        )}

        {!gateContent && (mode === 'signup' || needsProfileCompletion) && (
          <div className="apple-card mx-auto max-w-[680px] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <p className="type-callout">
                Register with your work details and reimbursement bank account. We will send a real
                verification email, and your Portal Admin must approve your account before first login.
              </p>
              {needsProfileCompletion && (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="text-[14px] font-medium text-accent hover:underline"
                >
                  Sign out
                </button>
              )}
            </div>

            <form onSubmit={handleSignupSubmit} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
                    Work Email (Username) *
                  </label>
                  <input
                    type="email"
                    required
                    disabled={needsProfileCompletion}
                    value={needsProfileCompletion ? authState.email : suEmail}
                    onChange={(e) => setSuEmail(e.target.value)}
                    placeholder="alex.lee@tjwang.com.my"
                    className="apple-input"
                  />
                  {(orgOptions?.allowedEmailDomains?.length ?? 0) > 0 && (
                    <p className="mt-1.5 text-[12px] text-label-secondary">
                      Allowed domains: {orgOptions!.allowedEmailDomains.join(', ')}
                    </p>
                  )}
                </div>

                {!needsProfileCompletion && (
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Password *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={suPassword}
                      onChange={(e) => setSuPassword(e.target.value)}
                      placeholder="Password"
                      className="apple-input"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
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
                    className="apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
                    IC / Staff No. *
                  </label>
                  <input
                    type="text"
                    required
                    value={suIcStaffNo}
                    onChange={(e) => setSuIcStaffNo(e.target.value)}
                    placeholder="e.g. IWC-0355 or 960101-01-5511"
                    className="apple-input font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={suMobile}
                    onChange={(e) => setSuMobile(e.target.value)}
                    placeholder="e.g. 012-710 8899"
                    className="apple-input"
                  />
                </div>
              </div>

              <div className="border-t border-separator/60 pt-5">
                <div className="flex items-center gap-2 text-[15px] font-semibold text-label mb-3">
                  <Building2 className="h-4 w-4 text-accent" />
                  Company &amp; Department
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Company *
                    </label>
                    <select
                      value={suCompanyId}
                      onChange={(e) => handleCompanyChange(e.target.value)}
                      className="apple-input"
                    >
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Department *
                    </label>
                    <select
                      value={suDepartmentId}
                      onChange={(e) => setSuDepartmentId(e.target.value)}
                      className="apple-input"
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

              <div className="border-t border-separator/60 pt-5">
                <div className="flex items-center gap-2 text-[15px] font-semibold text-label mb-3">
                  <ShieldCheck className="h-4 w-4 text-accent" />
                  Bank Details for Reimbursement
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Bank Name *
                    </label>
                    <select
                      value={suBankName}
                      onChange={(e) => setSuBankName(e.target.value)}
                      className="apple-input"
                    >
                      {MALAYSIAN_BANKS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Account Holder Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={suBankHolder}
                      onChange={(e) => setSuBankHolder(e.target.value)}
                      placeholder="Full name on bank account"
                      className="apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[14px] font-medium text-label mb-1.5">
                      Bank Account No. *
                    </label>
                    <input
                      type="text"
                      required
                      value={suBankAccountNo}
                      onChange={(e) => setSuBankAccountNo(e.target.value)}
                      placeholder="Digits only"
                      className="apple-input font-mono"
                    />
                  </div>
                </div>
              </div>

              {signupError && (
                <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[14px] text-danger">
                  {signupError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                {!needsProfileCompletion ? (
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="text-[14px] font-medium text-accent hover:underline"
                  >
                    Back to sign in
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={busy || companies.length === 0}
                  className="apple-btn-primary w-full sm:w-auto"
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
