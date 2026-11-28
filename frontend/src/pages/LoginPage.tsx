import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Building2 } from 'lucide-react';
import { VetanLogo } from '../components/common/anusyuti_logo';

interface LoginPageProps {
  onSuccess: () => void;
  onNavigateToSignup: () => void;
  onNavigateToRegisterCompany: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onSuccess, onNavigateToSignup, onNavigateToRegisterCompany }) => {
  const { login, verifyOtp, sessionMessage } = useAuth();
  const [otp, setOtp] = useState<{ challengeId: string; message: string; devOtp?: string } | null>(null);
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (otp) {
        await verifyOtp(otp.challengeId, code.trim());
        onSuccess();
        return;
      }
      const result = await login(email, password);
      if ('mfaRequired' in result) {
        setOtp(result);
        setCode('');
        return;
      }
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Login failed. Please verify credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center py-12 sm:px-6 lg:px-8 font-sans">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="inline-flex items-center justify-center px-6 py-4 rounded-2xl bg-white shadow-xl border border-slate-200/90 mx-auto transition-transform hover:scale-[1.02]">
          <VetanLogo size="lg" variant="horizontal" />
        </div>
        <p className="mt-4 text-xs text-slate-500 font-medium">
          Sign in to access your Human Resource Management System
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-xl">
        <div className="bg-white py-8 px-6 shadow-sm border border-slate-200 sm:rounded-2xl sm:px-10">
          {sessionMessage && !error && (
            <div role="status" className="mb-5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 font-medium">{sessionMessage}</div>
          )}
          {error && (
            <div role="alert" className="mb-5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
              {error}
            </div>
          )}
          {otp && (
            <form className="space-y-4 mb-6" onSubmit={handleSubmit}>
              <p className="text-xs text-slate-700">{otp.message}</p>
              {otp.devOtp && <p className="text-[11px] text-amber-700">Email is not configured here; your code is {otp.devOtp}.</p>}
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">One-time code
                <input autoFocus inputMode="numeric" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-lg tracking-[0.5em] text-center" />
              </label>
              <div className="flex gap-2">
                <button type="submit" disabled={loading || code.length !== 6} className="flex-1 rounded-lg bg-primary text-white py-2 text-sm font-semibold disabled:opacity-50">Verify</button>
                <button type="button" onClick={() => setOtp(null)} className="rounded-lg border border-slate-300 px-3 text-sm">Back</button>
              </div>
            </form>
          )}

          <form className="space-y-4" onSubmit={handleSubmit} hidden={!!otp}>
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Work Email Address
              </label>
              <div className="mt-1">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/25"
                  placeholder="name@company.com"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Password
              </label>
              <div className="mt-1">
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/25"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-semibold text-white bg-primary hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary/25 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? 'Authenticating with JWT...' : 'Sign In to Workspace'}
              </button>
            </div>
          </form>

          <div className="mt-6 text-center space-y-2">
            <div>
              <button
                onClick={onNavigateToSignup}
                className="text-xs text-indigo-600 hover:text-indigo-800 font-semibold cursor-pointer"
              >
                Don't have an account? Register new employee
              </button>
            </div>
            <div>
              <button
                onClick={onNavigateToRegisterCompany}
                className="text-xs text-accent hover:text-primary-hover font-bold cursor-pointer flex items-center justify-center gap-1 mx-auto"
              >
                <Building2 className="w-3.5 h-3.5" /> Register a New Company Workspace
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};