import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Arc FX Agent — Dashboard',
  description: 'Autonomous USDC → EURC working-balance top-up agent on Arc testnet.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
