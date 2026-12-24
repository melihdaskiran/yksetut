"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AccountAccessDeniedError } from "./access-error";
import { ProgressPanel } from "./progress-panel";
import { getRoomsGateway } from "./rooms-gateway";
import type { ProgressSummary } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

export function ProgressView({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [error, setError] = useState<{ message: string; accessDenied?: true } | null>(null);
  const requests = useRef<{ read?: AbortController; write?: AbortController }>({});

  const cancelRequests = useCallback(() => {
    const { read, write } = requests.current;
    requests.current = {};
    read?.abort();
    write?.abort();
  }, []);

  const denyAccess = useCallback((reason: AccountAccessDeniedError) => {
    cancelRequests();
    setSummary(null);
    setError({ message: reason.message, accessDenied: true });
  }, [cancelRequests]);

  const refresh = useCallback(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;

    requests.current.read?.abort();
    const request = new AbortController();
    requests.current.read = request;
    void gateway.getProgress(accountId, request.signal).then((next) => {
      if (requests.current.read !== request) return;
      setSummary(next);
      setError(null);
    }).catch((reason) => {
      if (requests.current.read !== request) return;
      if (reason instanceof AccountAccessDeniedError) denyAccess(reason);
      else setError({ message: errorMessage(reason, "İlerleme bilgisi yüklenemedi.") });
    }).finally(() => {
      if (requests.current.read === request) requests.current.read = undefined;
    });
  }, [accountId, denyAccess]);

  useEffect(() => {
    refresh();
    return cancelRequests;
  }, [cancelRequests, refresh]);

  async function saveGoal(targetMinutes: number) {
    const gateway = getRoomsGateway();
    if (!gateway) throw new Error("Hesap bağlantısı bulunamadı.");
    if (requests.current.write) throw new Error("Önceki hedef değişikliği kaydediliyor.");

    const request = new AbortController();
    requests.current.write = request;
    try {
      const next = await gateway.setGoal(accountId, targetMinutes, request.signal);
      request.signal.throwIfAborted();
      const read = requests.current.read;
      requests.current.read = undefined;
      read?.abort();
      setSummary(next);
      setError(null);
    } catch (reason) {
      if (requests.current.write === request && reason instanceof AccountAccessDeniedError) denyAccess(reason);
      throw reason;
    } finally {
      if (requests.current.write === request) requests.current.write = undefined;
    }
  }

  return (
    <ProgressPanel
      key={error?.accessDenied ? "access-denied" : "active"}
      summary={summary}
      error={error?.message ?? null}
      onRefresh={refresh}
      onSaveGoal={saveGoal}
      onClose={onClose}
    />
  );
}
