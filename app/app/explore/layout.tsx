import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Explore covers — articol',
  description: 'Browse album covers by visual style, dominant color, tone, genre and decade.',
};

export default function ExploreLayout({ children }: { children: React.ReactNode }) {
  return children;
}
