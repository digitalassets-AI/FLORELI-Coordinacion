import type { Metadata } from 'next';
import './globals.css';
import LicenseGate from '@/components/LicenseGate';

export const metadata: Metadata = {
  title: 'Floreli Coordinación — Coordinación, Recepción, Liquidación por Medida y Despacho Floral',
  description:
    'Sistema Integral de Coordinación, Recepción, Liquidación por Medida (60/65/70cm) y Despacho Floral en Tiempo Real (Tauri v2 + Next.js + Supabase)',
  manifest: '/manifest.json',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-[#EEF2F6] text-slate-900 selection:bg-teal-700 selection:text-white">
        <LicenseGate>{children}</LicenseGate>
      </body>
    </html>
  );
}
