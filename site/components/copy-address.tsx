'use client';

import { useState } from 'react';
import { Check, Copy } from '@phosphor-icons/react/ssr';

/**
 * A monospace address with a copy button, used in the deployments table where every row
 * is a value someone is about to paste into an .env file or a --factory/--renderer flag.
 */
export function CopyAddress({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(children);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      className="copy-address not-prose"
      title="Copy address"
    >
      <span>{children}</span>
      {copied ? (
        <Check size={12} data-copied="" />
      ) : (
        <Copy size={12} data-idle="" />
      )}
    </button>
  );
}
