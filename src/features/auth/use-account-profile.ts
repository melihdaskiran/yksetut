'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { accessError } from '../rooms/access-error';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { AccountProfile, ProfileInput } from './profile-model';

type ProfileStatus =
  | { status: 'loading' | 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; profile: AccountProfile };
type ProfileSnapshot = { accountId: string; accountRevision: number; state: ProfileStatus; admin?: boolean };

export function useAccountProfile(accountId: string | undefined, accountRevision: number, signal: AbortSignal | undefined) {
  const [snapshot, setSnapshot] = useState<ProfileSnapshot>();
  const readVersion = useRef(0);
  const current = snapshot?.accountId === accountId && snapshot?.accountRevision === accountRevision ? snapshot : undefined;
  const invalidate = useCallback(() => { readVersion.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!accountId || !signal || signal.aborted || !gateway) return;
    const version = ++readVersion.current;
    try {
      const [profile, isAdmin] = await Promise.all([
        gateway.getProfile(accountId, signal), gateway.isAdmin(accountId, signal).catch(() => false),
      ]);
      if (signal.aborted || version !== readVersion.current) return;
      setSnapshot({
        accountId,
        accountRevision,
        state: profile ? { status: 'ready', profile } : { status: 'missing' },
        admin: isAdmin,
      });
    } catch (error) {
      if (signal.aborted || version !== readVersion.current) return;
      setSnapshot({ accountId, accountRevision, state: { status: 'error', message: accessError(error, 'Profil yüklenemedi.') } });
    }
  }, [accountId, accountRevision, signal]);

  useEffect(() => {
    const scheduled = window.setTimeout(() => { void refresh(); }, 0);
    return () => {
      window.clearTimeout(scheduled);
      invalidate();
    };
  }, [invalidate, refresh]);

  async function complete(input: ProfileInput) {
    const gateway = getRoomsGateway();
    if (!accountId || !signal || signal.aborted || !gateway) throw new Error('Hesabına tekrar giriş yap.');
    const version = ++readVersion.current;
    const profile = await gateway.completeProfile(accountId, input, signal);
    if (signal.aborted || version !== readVersion.current) return;
    setSnapshot(previous => ({
      accountId,
      accountRevision,
      state: { status: 'ready', profile },
      admin: previous?.accountId === accountId && previous.accountRevision === accountRevision ? previous.admin : false,
    }));
  }

  const state: ProfileStatus = current?.state ?? { status: 'loading' };
  return { state, isAdmin: current?.admin === true, refresh, complete };
}
