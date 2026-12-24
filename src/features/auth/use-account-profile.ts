'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { accessError } from '../rooms/access-error';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { AccountProfile, ProfileInput } from './profile-model';

type ProfileStatus =
  | { status: 'loading' | 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; profile: AccountProfile };
type ProfileSnapshot = { accountId: string; state: ProfileStatus; admin?: boolean };

export function useAccountProfile(accountId?: string) {
  const [snapshot, setSnapshot] = useState<ProfileSnapshot>();
  const readVersion = useRef(0);
  const current = snapshot?.accountId === accountId ? snapshot : undefined;
  const invalidate = useCallback(() => { readVersion.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!accountId || !gateway) return;
    const version = ++readVersion.current;
    try {
      const [profile, isAdmin] = await Promise.all([
        gateway.getProfile(accountId), gateway.isAdmin(accountId).catch(() => false),
      ]);
      if (version !== readVersion.current) return;
      setSnapshot({
        accountId,
        state: profile ? { status: 'ready', profile } : { status: 'missing' },
        admin: isAdmin,
      });
    } catch (error) {
      if (version !== readVersion.current) return;
      setSnapshot({ accountId, state: { status: 'error', message: accessError(error, 'Profil yüklenemedi.') } });
    }
  }, [accountId]);

  useEffect(() => {
    const scheduled = window.setTimeout(() => { void refresh(); }, 0);
    return () => {
      window.clearTimeout(scheduled);
      invalidate();
    };
  }, [invalidate, refresh]);

  async function complete(input: ProfileInput) {
    const gateway = getRoomsGateway();
    if (!accountId || !gateway) throw new Error('Hesabına tekrar giriş yap.');
    const version = ++readVersion.current;
    const profile = await gateway.completeProfile(accountId, input);
    if (version !== readVersion.current) return;
    setSnapshot(previous => ({
      accountId,
      state: { status: 'ready', profile },
      admin: previous?.accountId === accountId ? previous.admin : false,
    }));
  }

  const state: ProfileStatus = current?.state ?? { status: 'loading' };
  return { state, isAdmin: current?.admin === true, refresh, complete };
}
