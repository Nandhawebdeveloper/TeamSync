import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Drawer, Toolbar } from '@mui/material';

import {
  closeMobileDrawer,
  selectMobileDrawerOpen,
  selectSidebarCollapsed,
} from '@/features/ui/uiSlice.js';
import ErrorBoundary from '@/shared/components/ErrorBoundary.jsx';
import PageLoader from '@/shared/components/PageLoader.jsx';
import { layout } from '@/shared/theme/tokens.js';
import SidebarContent from './Sidebar.jsx';
import TopBar from './TopBar.jsx';

/**
 * The authenticated application shell: fixed top bar, responsive sidebar, and a
 * scrolling content region that renders the active route.
 *
 * THE RESPONSIVE STRATEGY
 * -----------------------
 * Two Drawer components, not one that changes behaviour.
 *
 *   Mobile (< md)  -- `temporary`: overlays the content with a scrim, closes on
 *                     navigation. Rendered only when open, so it costs nothing
 *                     when closed.
 *   Desktop (>= md) -- `permanent`: always visible, part of the layout flow, and
 *                     collapsible to an icon rail.
 *
 * MUI's `sx={{ display: { xs: 'block', md: 'none' } }}` handles the switch in
 * CSS. Using a `useMediaQuery` hook instead would mean the first render on the
 * server or before hydration picks the wrong variant, producing a visible jump.
 * CSS media queries apply before the first paint.
 */
export function AppShell() {
  const dispatch = useDispatch();
  const collapsed = useSelector(selectSidebarCollapsed);
  const mobileOpen = useSelector(selectMobileDrawerOpen);

  const sidebarWidth = collapsed ? layout.sidebarCollapsedWidth : layout.sidebarWidth;

  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh' }}>
      <TopBar />

      {/* --- Mobile drawer ------------------------------------------------ */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => dispatch(closeMobileDrawer())}
        // Keeps the drawer markup mounted after first open. Re-creating it on
        // every open is measurably slower on low-end phones, which is exactly
        // where it matters.
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': {
            width: layout.sidebarWidth,
            boxSizing: 'border-box',
            borderRight: 1,
            borderColor: 'sidebar.border',
          },
        }}
      >
        <SidebarContent onNavigate={() => dispatch(closeMobileDrawer())} />
      </Drawer>

      {/* --- Desktop drawer ----------------------------------------------- */}
      <Drawer
        variant="permanent"
        sx={{
          display: { xs: 'none', md: 'block' },
          width: sidebarWidth,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: sidebarWidth,
            boxSizing: 'border-box',
            borderRight: 1,
            borderColor: 'sidebar.border',
            // Animates the collapse. `width` is not a compositor-friendly
            // property, but the sidebar is a single element and the alternative
            // (a transform) would leave a gap where the content should reflow.
            transition: (t) =>
              t.transitions.create('width', {
                easing: t.transitions.easing.sharp,
                duration: t.transitions.duration.enteringScreen,
              }),
            overflowX: 'hidden',
          },
        }}
        open
      >
        <SidebarContent collapsed={collapsed} />
      </Drawer>

      {/* --- Main content -------------------------------------------------- */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          // `minWidth: 0` is the fix for the classic flexbox overflow bug: a flex
          // child defaults to `min-width: auto`, so a wide table or code block
          // inside it forces the whole layout wider instead of scrolling. Without
          // this line the Kanban board would push the sidebar off screen.
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          bgcolor: 'background.default',
        }}
      >
        {/* Spacer matching the fixed AppBar's height, so content starts below
            it. Using the Toolbar component rather than a hardcoded padding keeps
            it correct across breakpoints where the bar's height changes. */}
        <Toolbar sx={{ height: layout.topBarHeight }} />

        <Box sx={{ flex: 1, p: { xs: 2, sm: 3 } }}>
          {/*
            ErrorBoundary INSIDE the shell: a crashing page leaves navigation
            usable. Suspense inside the boundary so a failed chunk download is
            caught as an error rather than hanging on the fallback forever.
          */}
          <ErrorBoundary>
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </Box>
      </Box>
    </Box>
  );
}

export default AppShell;
