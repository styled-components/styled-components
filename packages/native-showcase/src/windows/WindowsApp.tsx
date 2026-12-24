import React from 'react';
import { Linking, useColorScheme } from 'react-native';
import { setAnimationDebug, ThemeProvider } from 'styled-components/native';
import { CatalogView } from '@/CatalogView';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FpsMeter } from '@/components/FpsMeter';
import { darkTheme, lightTheme } from '@/theme/tokens';

if (__DEV__) setAnimationDebug('timeline');

function parseFocusSlug(url: string | null): string | undefined {
  if (!url) return undefined;
  const hashStart = url.indexOf('#');
  const withoutHash = hashStart === -1 ? url : url.slice(0, hashStart);
  const queryStart = withoutHash.indexOf('?');
  if (queryStart === -1) return undefined;
  try {
    const params = new URLSearchParams(withoutHash.slice(queryStart + 1));
    const focus = params.get('focus');
    return focus || undefined;
  } catch {
    return undefined;
  }
}

/** Root application shell for the Windows React Native showcase target. */
export function WindowsApp() {
  const scheme = useColorScheme() ?? 'light';
  const theme = scheme === 'dark' ? darkTheme : lightTheme;
  const [focusSlug, setFocusSlug] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    let active = true;
    Linking.getInitialURL()
      .then(url => {
        if (!active) return;
        const slug = parseFocusSlug(url);
        if (slug) setFocusSlug(slug);
      })
      .catch(() => undefined);

    const sub = Linking.addEventListener('url', ({ url }) => {
      const slug = parseFocusSlug(url);
      if (slug) setFocusSlug(slug);
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return (
    <ThemeProvider theme={theme}>
      <ErrorBoundary label="Showcase" variant="screen">
        <CatalogView focusSlug={focusSlug} />
      </ErrorBoundary>
      <FpsMeter />
    </ThemeProvider>
  );
}
