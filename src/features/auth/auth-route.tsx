import { Suspense } from "react";
import type { ComponentProps } from "react";
import { AuthPage } from "./auth-page";

export function AuthRoute({ mode }: Pick<ComponentProps<typeof AuthPage>, "mode">) {
  return (
    <Suspense fallback={<main className="auth-route-loading" role="status">Hesap ekranı yükleniyor…</main>}>
      <AuthPage mode={mode} />
    </Suspense>
  );
}
