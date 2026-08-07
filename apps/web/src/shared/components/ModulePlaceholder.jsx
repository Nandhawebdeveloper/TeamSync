import { Box, Chip, Paper, Stack, Typography } from '@mui/material';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';

/**
 * Marks a route that is scaffolded but not yet implemented.
 *
 * Deliberately explicit about WHICH module builds it, rather than a vague
 * "coming soon". While the app is under construction this doubles as a visible
 * roadmap, and it makes it obvious at a glance that a blank page is intentional
 * rather than broken.
 *
 * @param {{ module: string, title: string, features?: string[] }} props
 */
export function ModulePlaceholder({ module, title, features = [] }) {
  return (
    <Paper
      variant="outlined"
      sx={{
        p: { xs: 3, sm: 5 },
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 2,
        borderStyle: 'dashed',
        bgcolor: 'transparent',
      }}
    >
      <Box
        sx={{
          width: 48,
          height: 48,
          borderRadius: 2,
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'action.hover',
          color: 'text.secondary',
        }}
      >
        <ConstructionIcon />
      </Box>

      <Box>
        <Typography variant="h4" sx={{ mb: 0.5 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Scaffolded. Implementation lands in {module}.
        </Typography>
      </Box>

      {features.length > 0 && (
        <Stack
          direction="row"
          spacing={1}
          sx={{ flexWrap: 'wrap', justifyContent: 'center', gap: 1 }}
        >
          {features.map((feature) => (
            <Chip key={feature} label={feature} size="small" variant="outlined" />
          ))}
        </Stack>
      )}
    </Paper>
  );
}

export default ModulePlaceholder;
