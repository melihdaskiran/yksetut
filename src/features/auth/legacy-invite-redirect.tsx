"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { legacySalonPath } from "./auth-navigation";

export function LegacyInviteRedirect() {
  const router = useRouter();

  useEffect(() => {
    const target = legacySalonPath(window.location.search, window.location.hash);
    if (target) router.replace(target);
  }, [router]);

  return null;
}
