/**
 * Purpose: Team Invitation Acceptance Landing Page for WareSwarm.
 * Role in project: Resolves invite token and attaches authenticated user to target workspace.
 */
'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/useAuth';
import { Users, CheckCircle2 } from 'lucide-react';

function InviteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{ org_name: string; role: string } | null>(null);

  useEffect(() => {
    if (!token) {
      setErrorMsg('No invitation token was provided in the URL.');
    }
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    try {
      setSubmitting(true);
      setErrorMsg(null);
      const res = await api.acceptTeamInvite(token);
      setSuccessInfo({ org_name: res.org_name, role: res.role });
      setTimeout(() => {
        router.push('/simulator');
      }, 2000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to accept invitation. The token may be expired or invalid.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-surface border border-subtle rounded p-7 text-center">
        <div className="w-12 h-12 rounded bg-accent/15 border border-accent/30 flex items-center justify-center text-accent mx-auto mb-4">
          <Users className="w-6 h-6" />
        </div>

        <h1 className="text-xl font-semibold text-ink mb-2">Team invitation</h1>
        <p className="text-xs text-muted mb-6 leading-relaxed">
          You have been invited to collaborate on autonomous warehouse robot simulations in a WareSwarm workspace.
        </p>

        {errorMsg && (
          <div className="mb-6 p-3.5 rounded bg-danger/10 border border-danger/30 text-xs text-danger font-medium">
            {errorMsg}
          </div>
        )}

        {successInfo ? (
          <div className="p-3.5 rounded bg-success/10 border border-success/30 text-xs text-success font-medium mb-6 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Joined <strong>{successInfo.org_name}</strong> as <strong>{successInfo.role}</strong>. Redirecting to simulator...
            </span>
          </div>
        ) : (
          <div>
            {!isAuthenticated ? (
              <div className="space-y-4">
                <p className="text-xs text-warning bg-warning/10 border border-warning/30 p-3 rounded">
                  Please sign in or create an account to accept this invitation.
                </p>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/login?redirect=/invite?token=${token || ''}`}
                    className="flex-1 py-2.5 px-4 rounded bg-accent hover:bg-blue-500 font-medium text-xs text-white transition-colors"
                  >
                    Sign in
                  </Link>
                  <Link
                    href={`/signup?redirect=/invite?token=${token || ''}`}
                    className="flex-1 py-2.5 px-4 rounded bg-surface-2 hover:bg-surface border border-subtle font-medium text-xs text-ink transition-colors"
                  >
                    Sign up
                  </Link>
                </div>
              </div>
            ) : (
              <button
                onClick={handleAccept}
                disabled={submitting || !token}
                className="w-full py-2.5 px-4 rounded bg-accent hover:bg-blue-500 font-medium text-xs text-white transition-colors disabled:opacity-50"
              >
                {submitting ? 'Accepting Invitation...' : 'Accept & Join Workspace'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background flex items-center justify-center text-gray-400">Loading invite...</div>}>
      <InviteContent />
    </Suspense>
  );
}
