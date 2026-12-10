import { execFileSync } from 'node:child_process';
import type { MetadataRoute } from 'next';
import { docsOrigin, docsRoute } from '@/lib/shared';
import { source } from '@/lib/source';

function getLastModified(filePath: string): Date | undefined {
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI', '--', filePath], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
    return iso ? new Date(iso) : undefined;
  } catch {
    return undefined;
  }
}

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: Array<{ path: string; filePath: string }> = [
    { path: '/', filePath: 'app/(home)/page.tsx' },
    ...source
      .getPages()
      .filter((page) => page.url !== docsRoute)
      .map((page) => ({ path: page.url, filePath: `content/docs/${page.path}` })),
  ];

  return entries.map(({ path, filePath }) => {
    const lastModified = getLastModified(filePath);
    return {
      url: new URL(path, docsOrigin).href,
      ...(lastModified ? { lastModified } : {}),
    };
  });
}
