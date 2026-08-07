import { useDispatch, useSelector } from 'react-redux';
import { useColorScheme } from '@mui/material/styles';
import { AppBar, Avatar, Badge, Box, IconButton, InputBase, Toolbar, Tooltip } from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import MenuOpenIcon from '@mui/icons-material/MenuOpen';
import SearchIcon from '@mui/icons-material/Search';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';

import { openMobileDrawer, selectSidebarCollapsed, toggleSidebar } from '@/features/ui/uiSlice.js';
import { layout, radius } from '@/shared/theme/tokens.js';

/**
 * Application top bar: menu toggle, search, theme switch, notifications, avatar.
 *
 * @param {{ onMobileMenuClick?: () => void }} props
 */
export function TopBar() {
  const dispatch = useDispatch();
  const collapsed = useSelector(selectSidebarCollapsed);

  /**
   * MUI's colour-scheme hook. `mode` is the user's preference and may be
   * 'system'; `systemMode` resolves what 'system' currently means. Using `mode`
   * alone would show the wrong icon for a user on the system setting.
   */
  const { mode, systemMode, setMode } = useColorScheme();
  const resolvedMode = mode === 'system' ? systemMode : mode;
  const isDark = resolvedMode === 'dark';

  return (
    <AppBar
      position="fixed"
      sx={{
        // Sits above the permanent drawer so the top bar spans the full width,
        // which is the Slack/Linear layout. MUI's default drawer z-index is
        // 1200, so we need to exceed it explicitly.
        zIndex: (t) => t.zIndex.drawer + 1,
        bgcolor: 'background.paper',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Toolbar sx={{ height: layout.topBarHeight, gap: 1 }}>
        {/* Mobile: opens the temporary drawer. Hidden from md up. */}
        <IconButton
          edge="start"
          aria-label="Open navigation menu"
          onClick={() => dispatch(openMobileDrawer())}
          sx={{ display: { xs: 'inline-flex', md: 'none' } }}
        >
          <MenuIcon />
        </IconButton>

        {/* Desktop: collapses the permanent drawer to an icon rail. */}
        <Tooltip title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <IconButton
            edge="start"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => dispatch(toggleSidebar())}
            sx={{ display: { xs: 'none', md: 'inline-flex' } }}
          >
            {collapsed ? <MenuIcon /> : <MenuOpenIcon />}
          </IconButton>
        </Tooltip>

        {/* --- Search ------------------------------------------------------
            Presentational for now. Module 7 wires it to message search with a
            debounced query -- debouncing matters here because a keystroke-per-
            request search is the classic way to melt an API. */}
        <Box
          sx={{
            display: { xs: 'none', sm: 'flex' },
            alignItems: 'center',
            gap: 1,
            ml: 1,
            px: 1.5,
            height: 36,
            minWidth: 220,
            maxWidth: 420,
            flex: 1,
            borderRadius: `${radius.md}px`,
            border: 1,
            borderColor: 'divider',
            bgcolor: 'action.hover',
            '&:focus-within': { borderColor: 'primary.main' },
          }}
        >
          <SearchIcon fontSize="small" sx={{ color: 'text.disabled' }} />
          <InputBase
            placeholder="Search tasks, projects, messages…"
            inputProps={{ 'aria-label': 'Search' }}
            sx={{ flex: 1, fontSize: '0.875rem' }}
          />
        </Box>

        {/* Pushes the right-hand controls to the far edge. */}
        <Box sx={{ flexGrow: 1 }} />

        <Tooltip title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
          <IconButton
            aria-label="Toggle colour mode"
            onClick={() => setMode(isDark ? 'light' : 'dark')}
          >
            {isDark ? <LightModeIcon /> : <DarkModeIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title="Notifications">
          <IconButton aria-label="Notifications">
            {/* Live count arrives in Module 8. */}
            <Badge badgeContent={0} color="error">
              <NotificationsIcon />
            </Badge>
          </IconButton>
        </Tooltip>

        <Tooltip title="Account">
          <IconButton sx={{ ml: 0.5 }} aria-label="Account menu">
            <Avatar sx={{ width: 32, height: 32, fontSize: '0.8125rem' }}>NK</Avatar>
          </IconButton>
        </Tooltip>
      </Toolbar>
    </AppBar>
  );
}

export default TopBar;
