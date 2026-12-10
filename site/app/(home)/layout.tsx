import type { Metadata } from 'next';
import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
  },
};

// The landing page uses DocsLayout (not HomeLayout) so the docs sidebar is visible
// here too. The landing is the overview, and browsing should not require leaving it.
export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <DocsLayout tree={source.getPageTree()} {...baseOptions()}>
      {children}
    </DocsLayout>
  );
}
