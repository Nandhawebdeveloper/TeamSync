import { Component } from 'react';
import { Box, Button, Container, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';

/**
 * Catches render-time errors and shows a recoverable UI instead of a blank page.
 *
 * WHY THIS MUST BE A CLASS COMPONENT
 * ----------------------------------
 * There is no hook equivalent. `componentDidCatch` and
 * `getDerivedStateFromError` have no functional counterpart, so this is one of
 * the two remaining legitimate uses for a class in modern React. Every
 * "react-error-boundary"-style library is a wrapper around exactly this.
 *
 * WHAT IT DOES AND DOES NOT CATCH
 * -------------------------------
 * Catches: errors thrown during render, in lifecycle methods, and in constructors
 * of the subtree below it.
 *
 * Does NOT catch: event handlers, async code (setTimeout, promises), server-side
 * rendering, or errors thrown in the boundary itself. Those need ordinary
 * try/catch -- a very common misunderstanding, and the reason an error boundary
 * alone is not a complete safety net.
 *
 * WHY IT WRAPS THE ROUTES RATHER THAN THE WHOLE APP
 * ------------------------------------------------
 * Placed inside the shell, a crash in one page leaves the sidebar and top bar
 * intact so the user can navigate away. Wrapping the entire app means one broken
 * component blanks the whole screen and the only recovery is a browser reload.
 */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  /**
   * Runs during the render phase, so it must be pure -- state only, no logging.
   */
  static getDerivedStateFromError(error) {
    return { error };
  }

  /**
   * Runs during the commit phase, where side effects are allowed. This is where
   * error reporting belongs.
   */
  componentDidCatch(error, errorInfo) {
    // `componentStack` shows which component tree the error came from, which the
    // raw stack trace does not. Invaluable when the throw is inside a shared
    // component used in twelve places.
    console.error('Uncaught render error:', error, errorInfo.componentStack);

    // Module 12 wires a real reporter (Sentry or equivalent) in here.
  }

  handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;

    if (!error) {
      return this.props.children;
    }

    return (
      <Container maxWidth="sm">
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 2,
            py: 10,
          }}
        >
          <Typography variant="h2">Something went wrong</Typography>

          <Typography variant="body1" color="text.secondary">
            This page failed to render. The rest of the app is still working, so you can navigate
            elsewhere or try again.
          </Typography>

          {/*
            The message is shown only in development. In production it could
            expose internal details, and it means nothing to a user anyway.
          */}
          {import.meta.env.DEV && (
            <Box
              component="pre"
              sx={{
                mt: 1,
                p: 2,
                width: '100%',
                overflowX: 'auto',
                textAlign: 'left',
                fontSize: '0.8125rem',
                bgcolor: 'action.hover',
                borderRadius: 2,
              }}
            >
              {error.message}
            </Box>
          )}

          <Button variant="contained" startIcon={<RefreshIcon />} onClick={this.handleReset}>
            Try again
          </Button>
        </Box>
      </Container>
    );
  }
}

export default ErrorBoundary;
