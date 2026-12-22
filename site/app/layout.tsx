import type { Metadata } from 'next';
import { GoogleAnalytics } from '@next/third-parties/google';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { Roboto_Mono } from 'next/font/google';
import localFont from 'next/font/local';
import { ABX_DESCRIPTION } from '@/lib/about';
import { docsOrigin } from '@/lib/shared';
import './global.css';

const gaMeasurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();

const founders = localFont({
  src: [
    { path: './fonts/FoundersGrotesk-Regular.ttf', weight: '400', style: 'normal' },
    { path: './fonts/FoundersGrotesk-Medium.ttf', weight: '500', style: 'normal' },
  ],
  variable: '--font-founders',
  display: 'swap',
});

const robotoMono = Roboto_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-roboto-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(docsOrigin),
  title: {
    default: 'ABX Docs | Start building',
    template: '%s | ABX Docs',
  },
  description: ABX_DESCRIPTION,
  // og:image and twitter:image come from app/opengraph-image.png (Next file convention).
  twitter: {
    card: 'summary_large_image',
  },
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${founders.variable} ${robotoMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex flex-col min-h-screen">
        <RootProvider>{children}</RootProvider>
        {gaMeasurementId ? <GoogleAnalytics gaId={gaMeasurementId} /> : null}
      </body>
    </html>
  );
}
