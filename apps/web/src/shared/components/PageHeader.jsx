import { Box, Stack, Typography } from '@mui/material';

/**
 * Consistent page heading with optional description and action slot.
 *
 * Exists so every page does not reinvent its own title spacing and type scale.
 * Small shared components like this are what keep an interface feeling like one
 * product rather than twelve screens built by twelve people.
 *
 * @param {{ title: string, description?: string, action?: React.ReactNode }} props
 */
export function PageHeader({ title, description, action }) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      sx={{ mb: 3, gap: 2, alignItems: { sm: 'flex-start' }, justifyContent: 'space-between' }}
    >
      <Box sx={{ minWidth: 0 }}>
        {/* `component="h1"` keeps the document outline correct while the visual
            size comes from the h2 variant. Styling and semantics are separate
            concerns, and screen-reader users navigate by the latter. */}
        <Typography variant="h2" component="h1" sx={{ mb: description ? 0.5 : 0 }}>
          {title}
        </Typography>

        {description && (
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        )}
      </Box>

      {action && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
    </Stack>
  );
}

export default PageHeader;
