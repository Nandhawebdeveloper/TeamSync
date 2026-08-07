import { Provider } from 'react-redux';
import { CssBaseline, ThemeProvider } from '@mui/material';

import { store } from '@/app/store.js';
import AppRouter from '@/routes/AppRouter.jsx';
import { theme } from '@/shared/theme/theme.js';

/**
 * Composition root: the providers every part of the app depends on.
 *
 * PROVIDER ORDER
 * --------------
 * Redux outermost, because theme and routing never read from the store but a
 * future theme preference stored per user would. Keeping the data layer outside
 * the presentation layer means that direction of dependency stays available.
 *
 * `defaultMode="system"` respects the operating system's dark-mode setting on
 * first visit, rather than assuming light. Once the user toggles explicitly, MUI
 * persists the choice and honours it from then on.
 *
 * `CssBaseline` normalises browser default styles and applies our background and
 * text colours to <body>. `enableColorScheme` sets the CSS `color-scheme`
 * property, which tells the BROWSER to render its own widgets -- scrollbars,
 * form controls, autofill backgrounds -- in dark variants. Without it those stay
 * stubbornly light and look broken against a dark page.
 */
export function App() {
  return (
    <Provider store={store}>
      <ThemeProvider
        theme={theme}
        defaultMode="system"
        // Must match the key read by the inline script in index.html that
        // prevents the light-mode flash on load.
        modeStorageKey="teamsync-color-scheme"
      >
        <CssBaseline enableColorScheme />
        <AppRouter />
      </ThemeProvider>
    </Provider>
  );
}

export default App;
