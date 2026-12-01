import { LegacyInviteRedirect } from '../features/auth/legacy-invite-redirect';
import LandingPage from '../features/landing/landing-page';

export default function HomePage() {
  return (
    <>
      <LegacyInviteRedirect />
      <LandingPage />
    </>
  );
}
