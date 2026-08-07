import { Box, CircularProgress, Typography } from '@mui/material';

/**
 * Suspense fallback shown while a lazily-loaded route chunk downloads.
 *
 * The `delayMs` behaviour matters more than it looks. On a fast connection a
 * chunk arrives in ~50ms, and showing a spinner for 50ms produces a visible
 * flash that reads as jank -- the interface feels LESS responsive than showing
 * nothing at all. So we render nothing until the wait is long enough that a user
 * would otherwise wonder whether their click registered.
 *
 * 300ms is the usual threshold from perceived-performance research: below it a
 * transition feels instantaneous.
 *
 * @param {{ message?: string, delayMs?: number }} props
 */
export function PageLoader({ message = 'Loading…', delayMs = 300 }) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        minHeight: 240,
        width: '100%',
        // A pure-CSS delayed fade-in. Doing this with setTimeout and state would
        // cost a render and an effect on every route change; an animation with a
        // delay is handled entirely by the compositor.
        opacity: 0,
        animation: `fadeIn 200ms ease-out ${delayMs}ms forwards`,
        '@keyframes fadeIn': {
          to: { opacity: 1 },
        },
      }}
      // Announces the loading state to screen readers, which otherwise get no
      // signal that anything is happening.
      role="status"
      aria-live="polite"
    >
      <CircularProgress size={28} thickness={4} />
      <Typography variant="body2" color="text.secondary">
        {message}
      </Typography>
    </Box>
  );
}

export default PageLoader;
