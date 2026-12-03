import type { Metadata } from 'next';
import { AdminPage } from '../../features/admin/admin-page';

export const metadata: Metadata = {
  title: 'Yönetim',
  robots: { index: false, follow: false },
};

export default function AdminRoute() {
  return <AdminPage />;
}
