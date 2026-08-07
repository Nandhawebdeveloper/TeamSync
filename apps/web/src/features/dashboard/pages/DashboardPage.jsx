import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import TodayIcon from '@mui/icons-material/TodayOutlined';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import DoneIcon from '@mui/icons-material/TaskAltOutlined';

import ModulePlaceholder from '@/shared/components/ModulePlaceholder.jsx';
import PageHeader from '@/shared/components/PageHeader.jsx';

/**
 * The stat tiles from the spec. Values are placeholders until Module 10 wires
 * the aggregate endpoint.
 *
 * Declared as data so the tile markup exists once. Four near-identical Card
 * blocks copy-pasted is how they end up with three different paddings.
 */
const STATS = [
  { label: 'Active projects', value: '—', icon: FolderIcon, color: 'primary.main' },
  { label: 'Due today', value: '—', icon: TodayIcon, color: 'warning.main' },
  { label: 'Pending tasks', value: '—', icon: PendingIcon, color: 'info.main' },
  { label: 'Completed', value: '—', icon: DoneIcon, color: 'success.main' },
];

export function DashboardPage() {
  return (
    <Box>
      <PageHeader title="Dashboard" description="Your workspace at a glance." />

      {/*
        CSS Grid via `repeat(auto-fit, minmax(...))` rather than MUI's Grid
        component. The tiles reflow based on AVAILABLE WIDTH instead of fixed
        breakpoints, so they stay correct inside a collapsed sidebar, a split
        screen, or any container width we have not anticipated. Fewer moving
        parts and no wrapper divs.
      */}
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          mb: 3,
        }}
      >
        {STATS.map((stat) => {
          const Icon = stat.icon;

          return (
            <Card key={stat.label}>
              <CardContent>
                <Stack direction="row" spacing={2} alignItems="center">
                  <Box
                    sx={{
                      width: 40,
                      height: 40,
                      borderRadius: 2,
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                      color: stat.color,
                      bgcolor: 'action.hover',
                    }}
                  >
                    <Icon fontSize="small" />
                  </Box>

                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h3" sx={{ lineHeight: 1.1 }}>
                      {stat.value}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap>
                      {stat.label}
                    </Typography>
                  </Box>
                </Stack>
              </CardContent>
            </Card>
          );
        })}
      </Box>

      <ModulePlaceholder
        module="Module 10"
        title="Dashboard widgets"
        features={[
          'Productivity statistics',
          'Team activity feed',
          'Online members',
          'Notifications',
        ]}
      />
    </Box>
  );
}

export default DashboardPage;
