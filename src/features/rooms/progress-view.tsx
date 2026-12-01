"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ProgressPanel } from "./progress-panel";
import { getRoomsGateway } from "./rooms-gateway";
import type { ProgressSummary } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

export function ProgressView({ onClose }: { onClose: () => void }) {
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const version = useRef(0);
  const invalidate = useCallback(() => { version.current++; }, []);
  const refresh = useCallback(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;
    const request = ++version.current;
    void gateway.getProgress().then((next) => {
      if (request === version.current) {
        setSummary(next);
        setError(null);
      }
    }).catch((reason) => {
      if (request === version.current) {
        setError(errorMessage(reason, "İlerleme bilgisi yüklenemedi."));
      }
    });
  }, []);

  useEffect(() => {
    refresh();
    return invalidate;
  }, [invalidate, refresh]);

  async function saveGoal(targetMinutes: number) {
    const gateway = getRoomsGateway();
    if (!gateway) throw new Error("Hesap bağlantısı bulunamadı.");
    const next = await gateway.setGoal(targetMinutes);
    invalidate();
    setSummary(next);
    setError(null);
  }

  return <ProgressPanel summary={summary} error={error} onRefresh={refresh} onSaveGoal={saveGoal} onClose={onClose} />;
}
