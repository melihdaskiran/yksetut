"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AccountAccessDeniedError } from "./access-error";
import { ProgressPanel } from "./progress-panel";
import { getRoomsGateway } from "./rooms-gateway";
import type { ProgressSummary } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

type ProgressViewProps = { accountId: string; sessionSignal: AbortSignal; onClose: () => void };

export function ProgressView({ accountId, sessionSignal, onClose }: ProgressViewProps) {
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panelRevision, setPanelRevision] = useState(0);
  const requests = useRef<{ read?: AbortController; write?: AbortController }>({});

  const cancelRequests = useCallback(() => {
    const { read, write } = requests.current;
    requests.current = {};
    read?.abort();
    write?.abort();
  }, []);

  const resetProgress = useCallback(() => {
    cancelRequests();
    setSummary(null);
    setError(null);
    setPanelRevision(revision => revision + 1);
  }, [cancelRequests]);

  const denyAccess = useCallback((reason: AccountAccessDeniedError) => {
    resetProgress();
    setError(reason.message);
  }, [resetProgress]);

  const refresh = useCallback(() => {
    if (sessionSignal.aborted) return;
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
      else setError(errorMessage(reason, "İlerleme bilgisi yüklenemedi."));
    }).finally(() => {
      if (requests.current.read === request) requests.current.read = undefined;
    });
  }, [accountId, denyAccess, sessionSignal]);

  useEffect(() => {
    function onPageHide(event: PageTransitionEvent) {
      // Remove personal progress before the browser freezes its history entry.
      if (event.persisted) flushSync(resetProgress);
    }
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      resetProgress();
      refresh();
    }

    // Auth notifications can arrive before React unmounts the progress view.
    sessionSignal.addEventListener("abort", cancelRequests, { once: true });
    refresh();
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      sessionSignal.removeEventListener("abort", cancelRequests);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      cancelRequests();
    };
  }, [cancelRequests, refresh, resetProgress, sessionSignal]);

  async function saveGoal(targetMinutes: number) {
    sessionSignal.throwIfAborted();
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
      key={panelRevision}
      summary={summary}
      error={error}
      onRefresh={refresh}
      onSaveGoal={saveGoal}
      onClose={onClose}
    />
  );
}
