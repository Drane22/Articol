import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Saved covers — articol',
  description: 'The album covers you saved in this browser.',
};

export default function SavedLayout({ children }: { children: React.ReactNode }) {
  return children;
}
