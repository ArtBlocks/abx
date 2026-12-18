import { NextRequest, NextResponse } from 'next/server';
import { isMarkdownPreferred, rewritePath } from 'fumadocs-core/negotiation';
import { docsContentRoute, docsOrigin, docsRoute } from '@/lib/shared';

const { rewrite: rewriteDocs } = rewritePath(
  `${docsRoute}{/*path}`,
  `${docsContentRoute}{/*path}/content.md`,
);
const { rewrite: rewriteSuffix } = rewritePath(
  `${docsRoute}{/*path}.md`,
  `${docsContentRoute}{/*path}/content.md`,
);

function rewriteWithCanonical(request: NextRequest, target: string, canonicalPath: string) {
  const canonicalUrl = new URL(canonicalPath === docsRoute ? '/' : canonicalPath, docsOrigin).href;
  const response = NextResponse.rewrite(new URL(target, request.nextUrl));
  response.headers.set('Link', `<${canonicalUrl}>; rel="canonical"`);
  return response;
}

export default function proxy(request: NextRequest) {
  const result = rewriteSuffix(request.nextUrl.pathname);
  if (result) {
    return rewriteWithCanonical(request, result, request.nextUrl.pathname.replace(/\.md$/, ''));
  }

  if (isMarkdownPreferred(request)) {
    const result = rewriteDocs(request.nextUrl.pathname);

    if (result) {
      return rewriteWithCanonical(request, result, request.nextUrl.pathname);
    }
  }

  return NextResponse.next();
}
