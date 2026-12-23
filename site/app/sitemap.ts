import { execFileSync } from 'node:child_process';
import type { MetadataRoute } from 'next';
import { docsOrigin, docsRoute } from '@/lib/shared';
import { source } from '@/lib/source';

function getShallowRoots(): Set<string> {
  try {
    const isShallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
    if (isShallow !== 'true') return new Set();
    const roots = execFileSync('git', ['rev-list', '--max-parents=0', 'HEAD'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    return new Set(
      roots
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

function getLastModified(filePath: string, shallowRoots: Set<string>): Date | undefined {
  try {
    const output = execFileSync('git', ['log', '-1', '--format=%H%n%cI', '--', filePath], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
    if (!output) return undefined;
    const [hash, iso] = output.split('\n');
    if (!hash || !iso || shallowRoots.has(hash)) return undefined;
    return new Date(iso);
  } catch {
    return undefined;
  }
}

export default function sitemap(): MetadataRoute.Sitemap {
  const shallowRoots = getShallowRoots();
  const entries: Array<{ path: string; filePath: string }> = [
    { path: '/', filePath: 'app/(home)/page.tsx' },
    ...source
      .getPages()
      .filter((page) => page.url !== docsRoute)
      .map((page) => ({ path: page.url, filePath: `content/docs/${page.path}` })),
  ];

  return entries.map(({ path, filePath }) => {
    const lastModified = getLastModified(filePath, shallowRoots);
    return {
      url: new URL(path, docsOrigin).href,
      ...(lastModified ? { lastModified } : {}),
    };
  });
}
