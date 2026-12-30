import { AuthLinkRedirect } from '../features/auth/auth-link-redirect';
import LandingPage from '../features/landing/landing-page';

export default function HomePage() {
  return (
    <>
      <AuthLinkRedirect home />
      <LandingPage />
    </>
  );
}
