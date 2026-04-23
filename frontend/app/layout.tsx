import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Continuous Pipeline Monitoring — Cellen × DAIS',
  description: 'Long-endurance hydrogen drones paired with AI detection for continuous pipeline oversight. Catch excavation, intrusion, and terrain change in near real time.',
  icons: { icon: '/favicon.ico' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
