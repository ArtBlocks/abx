'use client';

import { use, useEffect, useId, useState } from 'react';
import { useTheme } from 'next-themes';
import styles from './mermaid.module.css';

export function Mermaid({ chart }: { chart: string }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return;
  return <MermaidContent chart={chart} />;
}

const cache = new Map<string, Promise<unknown>>();

function cachePromise<T>(key: string, setPromise: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached) return cached as Promise<T>;

  const promise = setPromise();
  cache.set(key, promise);
  return promise;
}

function MermaidContent({ chart }: { chart: string }) {
  const id = useId();
  const { resolvedTheme } = useTheme();
  const { default: mermaid } = use(cachePromise('mermaid', () => import('mermaid')));

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    fontFamily: 'var(--font-sans), sans-serif',
    themeCSS: 'margin: 1.5rem auto 0;',
    theme: 'base',
    themeVariables:
      resolvedTheme === 'dark'
        ? {
            primaryColor: '#1c1c1c',
            primaryTextColor: '#ffffff',
            primaryBorderColor: '#ffffff',
            lineColor: '#ffffff',
            secondaryColor: '#141414',
            tertiaryColor: '#1c1c1c',
            background: '#141414',
            mainBkg: '#1c1c1c',
            nodeBorder: '#ffffff',
            clusterBkg: '#1c1c1c',
            titleColor: '#ffffff',
            edgeLabelBackground: '#141414',
          }
        : {
            primaryColor: '#f4f4f3',
            primaryTextColor: '#141414',
            primaryBorderColor: '#141414',
            lineColor: '#141414',
            secondaryColor: '#ffffff',
            tertiaryColor: '#f4f4f3',
            background: '#ffffff',
            mainBkg: '#f4f4f3',
            nodeBorder: '#141414',
            clusterBkg: '#f4f4f3',
            titleColor: '#141414',
            edgeLabelBackground: '#ffffff',
          },
  });

  const { svg, bindFunctions } = use(
    cachePromise(`${chart}-${resolvedTheme}`, () => {
      return mermaid.render(id, chart.replaceAll('\\n', '\n'));
    }),
  );

  return (
    <div
      className={styles.wrap}
      ref={(container) => {
        if (container) bindFunctions?.(container);
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
