import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';

import { paths } from '@/routes/paths.js';

/**
 * 404 page for any unmatched route.
 *
 * The "Back to dashboard" link uses RouterLink rather than an <a href>, so it
 * navigates client-side instead of triggering a full page reload that would
 * re-download the bundle and discard application state.
 */
export function NotFoundPage() {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        gap: 2,
        py: 10,
      }}
    >
      <Typography variant="h1" sx={{ fontSize: '4rem', color: 'text.disabled' }}>
        404
      </Typography>

      <Typography variant="h3">Page not found</Typography>

      <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 420 }}>
        That page does not exist, or it may have been moved.
      </Typography>

      <Button component={RouterLink} to={paths.dashboard} variant="contained" sx={{ mt: 1 }}>
        Back to dashboard
      </Button>
    </Box>
  );
}

export default NotFoundPage;
