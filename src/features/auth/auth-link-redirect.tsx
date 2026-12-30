"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect } from "react";
import { failedConfirmationPath, legacySalonPath } from "./auth-navigation";

export function AuthLinkRedirect({ home = false }: { home?: boolean }) {
  const router = useRouter();

  useLayoutEffect(() => {
    const { pathname, search, hash } = window.location;
    const failure = failedConfirmationPath(search, hash);
    if (failure) {
      // Discard provider details before the salon initializes its Auth client.
      window.history.replaceState(window.history.state, "", pathname);
      router.replace(failure);
      return;
    }
    if (!home) return;
    const target = legacySalonPath(search, hash);
    if (target) router.replace(target);
  }, [home, router]);

  return null;
}
