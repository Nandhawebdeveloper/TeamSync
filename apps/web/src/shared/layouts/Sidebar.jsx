import { NavLink, useLocation } from 'react-router-dom';
import {
  Box,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';

import { layout } from '@/shared/theme/tokens.js';
import { navigationSections } from './navigation.js';

/**
 * Sidebar contents, shared by the permanent desktop drawer and the temporary
 * mobile one.
 *
 * Extracted so the two drawers cannot drift apart. Duplicating this markup is the
 * usual approach and it always ends with the mobile menu missing an item someone
 * added to desktop.
 *
 * @param {{ collapsed?: boolean, onNavigate?: () => void }} props
 * @param {boolean} [props.collapsed] Icon-only rail (desktop only).
 * @param {() => void} [props.onNavigate] Called after a link is clicked, so the
 *   mobile drawer can close itself.
 */
export function SidebarContent({ collapsed = false, onNavigate }) {
  const { pathname } = useLocation();

  return (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'sidebar.bg',
      }}
    >
      {/* --- Brand ------------------------------------------------------- */}
      <Box
        sx={{
          height: layout.topBarHeight,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: collapsed ? 0 : 2.5,
          justifyContent: collapsed ? 'center' : 'flex-start',
          flexShrink: 0,
        }}
      >
        <Box
          sx={{
            width: 32,
            height: 32,
            borderRadius: 2,
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
            bgcolor: 'primary.main',
            color: 'primary.contrastText',
            fontWeight: 700,
            fontSize: '0.9rem',
          }}
        >
          TS
        </Box>

        {/*
          Unmounted rather than hidden when collapsed. Keeping it in the DOM with
          `display: none` would leave the text discoverable by screen readers and
          by in-page search, which is misleading when it is not visible.
        */}
        {!collapsed && (
          <Typography variant="h5" noWrap sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>
            TeamSync
          </Typography>
        )}
      </Box>

      <Divider sx={{ borderColor: 'sidebar.border' }} />

      {/* --- Navigation --------------------------------------------------- */}
      <Box sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', py: 1.5 }}>
        {navigationSections.map((section) => (
          <Box key={section.id} sx={{ mb: 1.5 }}>
            {section.label && !collapsed && (
              <Typography
                variant="caption"
                sx={{
                  display: 'block',
                  px: 3,
                  pb: 0.5,
                  color: 'text.secondary',
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  fontSize: '0.6875rem',
                }}
              >
                {section.label}
              </Typography>
            )}

            <List disablePadding sx={{ px: 1.5 }}>
              {section.items.map((item) => {
                /*
                  Active-state matching.

                  `pathname.startsWith(item.path)` alone is wrong: '/projects'
                  would also match '/projects-archive'. Requiring the next
                  character to be a '/' means a nested route like
                  /projects/12/board correctly highlights "Projects" while a
                  sibling route does not.
                */
                const isActive = pathname === item.path || pathname.startsWith(`${item.path}/`);

                const Icon = item.icon;

                const button = (
                  <ListItemButton
                    component={NavLink}
                    to={item.path}
                    onClick={onNavigate}
                    sx={{
                      minHeight: 40,
                      px: collapsed ? 1.5 : 2,
                      justifyContent: collapsed ? 'center' : 'flex-start',
                      color: isActive ? 'sidebar.itemActiveText' : 'text.secondary',
                      bgcolor: isActive ? 'sidebar.itemActive' : 'transparent',
                      '&:hover': {
                        bgcolor: isActive ? 'sidebar.itemActive' : 'sidebar.itemHover',
                      },
                    }}
                    // Tells assistive technology which item represents the
                    // current page. Colour alone conveys nothing to a screen
                    // reader, and this is a WCAG requirement, not a nicety.
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <ListItemIcon
                      sx={{
                        minWidth: collapsed ? 0 : 36,
                        color: 'inherit',
                      }}
                    >
                      <Icon fontSize="small" />
                    </ListItemIcon>

                    {!collapsed && (
                      <ListItemText
                        primary={item.label}
                        primaryTypographyProps={{
                          fontSize: '0.875rem',
                          fontWeight: isActive ? 600 : 500,
                        }}
                      />
                    )}
                  </ListItemButton>
                );

                // When collapsed the label is gone, so a tooltip is the only way
                // to identify the icon. Without it the rail is unusable.
                return (
                  <Box key={item.path} component="li" sx={{ listStyle: 'none' }}>
                    {collapsed ? (
                      <Tooltip title={item.label} placement="right">
                        {button}
                      </Tooltip>
                    ) : (
                      button
                    )}
                  </Box>
                );
              })}
            </List>
          </Box>
        ))}
      </Box>

      {/* --- Footer ------------------------------------------------------- */}
      {!collapsed && (
        <>
          <Divider sx={{ borderColor: 'sidebar.border' }} />
          <Stack sx={{ p: 2 }} spacing={0.25}>
            <Typography variant="caption" color="text.secondary">
              TeamSync
            </Typography>
            <Typography variant="caption" color="text.disabled">
              v0.1.0 · Module 0
            </Typography>
          </Stack>
        </>
      )}
    </Box>
  );
}

export default SidebarContent;
