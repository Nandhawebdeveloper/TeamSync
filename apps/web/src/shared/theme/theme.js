import { createTheme } from '@mui/material/styles';

import { brand, elevation, neutral, radius, semantic } from './tokens.js';

/**
 * The MUI theme.
 *
 * DARK MODE VIA CSS VARIABLES
 * ---------------------------
 * `cssVariables` makes MUI emit its palette as real CSS custom properties and
 * switch schemes by flipping ONE attribute on <html>. The older approach built a
 * whole new theme object on toggle, which re-rendered every styled component in
 * the tree -- visibly janky on a large page.
 *
 * With CSS variables the toggle is a single attribute write and the browser
 * repaints natively. It also lets the inline script in index.html set the scheme
 * before first paint, which is what eliminates the white flash on load.
 *
 * `colorSchemeSelector: 'data-color-scheme'` must match the attribute that
 * script writes.
 */
export const theme = createTheme({
  cssVariables: {
    colorSchemeSelector: 'data-color-scheme',
  },

  colorSchemes: {
    light: {
      palette: {
        primary: {
          main: brand[600],
          light: brand[400],
          dark: brand[700],
          contrastText: '#FFFFFF',
        },
        secondary: { main: neutral[600] },

        success: { main: semantic.success.main, dark: semantic.success.dark },
        warning: { main: semantic.warning.main, dark: semantic.warning.dark },
        error: { main: semantic.error.main, dark: semantic.error.dark },
        info: { main: semantic.info.main, dark: semantic.info.dark },

        background: {
          // The page is faintly grey and cards are pure white. That inversion of
          // the usual "white page, grey cards" is what makes surfaces read as
          // raised without needing heavy shadows.
          default: neutral[50],
          paper: '#FFFFFF',
        },

        text: {
          primary: neutral[900],
          secondary: neutral[500],
          disabled: neutral[400],
        },

        divider: neutral[200],

        // Custom slots. MUI merges unknown keys into the palette, so
        // `theme.palette.sidebar.bg` is available in any sx prop.
        sidebar: {
          bg: '#FFFFFF',
          border: neutral[200],
          itemHover: neutral[100],
          itemActive: brand[50],
          itemActiveText: brand[700],
        },
      },
    },

    dark: {
      palette: {
        primary: {
          // A LIGHTER indigo in dark mode, not the same 600. A colour tuned for
          // contrast against white fails against near-black -- this is the most
          // common dark-mode mistake, and it shows up as unreadable buttons.
          main: brand[400],
          light: brand[300],
          dark: brand[600],
          contrastText: neutral[950],
        },
        secondary: { main: neutral[400] },

        success: { main: semantic.success.main },
        warning: { main: semantic.warning.main },
        error: { main: semantic.error.main },
        info: { main: semantic.info.main },

        background: {
          // Not pure black. #020617 with a slightly lighter paper preserves the
          // sense of layering; true black flattens everything and causes halation
          // against light text on OLED screens.
          default: neutral[950],
          paper: '#0B1220',
        },

        text: {
          primary: neutral[100],
          secondary: neutral[400],
          disabled: neutral[600],
        },

        // Semi-transparent so borders sit correctly on any surface beneath them.
        divider: 'rgba(148, 163, 184, 0.16)',

        sidebar: {
          bg: '#0B1220',
          border: 'rgba(148, 163, 184, 0.16)',
          itemHover: 'rgba(148, 163, 184, 0.08)',
          itemActive: 'rgba(99, 102, 241, 0.16)',
          itemActiveText: brand[300],
        },
      },
    },
  },

  shape: {
    borderRadius: radius.md,
  },

  typography: {
    // System font stack. No webfont request means no layout shift and no render
    // blocking -- and no third-party origin, which would otherwise need adding to
    // our Content-Security-Policy. Inter is used when the user happens to have
    // it; Segoe UI covers Windows and looks close enough.
    fontFamily: [
      'Inter',
      '-apple-system',
      'BlinkMacSystemFont',
      '"Segoe UI"',
      'Roboto',
      '"Helvetica Neue"',
      'Arial',
      'sans-serif',
    ].join(','),

    // Tightened letter-spacing on headings. Material's defaults are tuned for
    // Roboto at larger optical sizes and look loose in a dense dashboard.
    h1: { fontSize: '2rem', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.2 },
    h2: { fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.25 },
    h3: { fontSize: '1.25rem', fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.3 },
    h4: { fontSize: '1.125rem', fontWeight: 600, letterSpacing: '-0.01em' },
    h5: { fontSize: '1rem', fontWeight: 600 },
    h6: { fontSize: '0.875rem', fontWeight: 600 },

    body1: { fontSize: '0.9375rem', lineHeight: 1.6 },
    body2: { fontSize: '0.875rem', lineHeight: 1.55 },
    caption: { fontSize: '0.75rem', lineHeight: 1.5 },

    button: {
      fontWeight: 500,
      // Material's default ALL-CAPS button text is the single strongest visual
      // tell of an unstyled MUI app. Every product we are benchmarking against
      // uses sentence case.
      textTransform: 'none',
    },
  },

  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // Custom scrollbars. Small, but the default Windows scrollbar is wide
        // and light grey, and looks broken inside a dark sidebar.
        '*::-webkit-scrollbar': { width: 10, height: 10 },
        '*::-webkit-scrollbar-track': { background: 'transparent' },
        '*::-webkit-scrollbar-thumb': {
          backgroundColor: 'var(--mui-palette-divider)',
          borderRadius: radius.full,
          border: '2px solid transparent',
          backgroundClip: 'content-box',
        },
        '*::-webkit-scrollbar-thumb:hover': {
          backgroundColor: 'var(--mui-palette-text-disabled)',
        },
        // Respect a user's reduced-motion preference. This is an accessibility
        // requirement (WCAG 2.3.3), not a nicety: animation can trigger nausea
        // and migraines for people with vestibular disorders.
        '@media (prefers-reduced-motion: reduce)': {
          '*, *::before, *::after': {
            animationDuration: '0.01ms !important',
            transitionDuration: '0.01ms !important',
          },
        },
      },
    },

    MuiButton: {
      defaultProps: {
        // Flat by default. Material's raised buttons with shadows read as dated
        // next to Linear or Notion.
        disableElevation: true,
      },
      styleOverrides: {
        root: { borderRadius: radius.md, paddingInline: 16 },
        sizeSmall: { paddingInline: 12 },
      },
    },

    MuiPaper: {
      // Turns off MUI's dark-mode "elevation overlay", which lightens a surface
      // in proportion to its elevation. We control surface colour deliberately
      // via tokens, and the overlay fights that.
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { backgroundImage: 'none' },
      },
    },

    MuiCard: {
      styleOverrides: {
        root: ({ theme: t }) => ({
          border: `1px solid ${t.palette.divider}`,
          borderRadius: radius.lg,
          boxShadow: elevation.xs,
        }),
      },
    },

    MuiTextField: {
      defaultProps: { size: 'small', variant: 'outlined' },
    },

    MuiChip: {
      styleOverrides: {
        root: { borderRadius: radius.sm, fontWeight: 500 },
        sizeSmall: { height: 22, fontSize: '0.75rem' },
      },
    },

    MuiTooltip: {
      defaultProps: { arrow: true, enterDelay: 400 },
    },

    MuiListItemButton: {
      styleOverrides: {
        root: { borderRadius: radius.md },
      },
    },

    MuiAppBar: {
      defaultProps: { elevation: 0, color: 'inherit' },
    },
  },
});

export default theme;
