/**
 * Design tokens.
 *
 * WHY A SEPARATE TOKENS FILE
 * --------------------------
 * Colours defined inline in components (`sx={{ color: '#4F46E5' }}`) scatter the
 * design system across hundreds of files. Changing the brand colour then means a
 * find-and-replace that inevitably misses the three places someone wrote
 * `#4f46e5` in lowercase. Tokens are the single source; the theme consumes them;
 * components reference semantic names like `primary.main`.
 *
 * WHY THESE COLOURS
 * -----------------
 * The reference products (Linear, Notion, Slack) share a recognisable formula:
 * a saturated accent used sparingly, a near-neutral surface palette doing most
 * of the work, and generous contrast between text tiers. What makes an interface
 * read as "enterprise" is restraint -- one accent colour, lots of neutrals -- not
 * a wide palette.
 *
 * The neutral ramp below is Tailwind's slate scale. It is a well-tuned set of
 * perceptually even steps, which is genuinely hard to produce by hand.
 */

/** Indigo. The single accent, used for primary actions and active navigation. */
export const brand = {
  50: '#EEF2FF',
  100: '#E0E7FF',
  200: '#C7D2FE',
  300: '#A5B4FC',
  400: '#818CF8',
  500: '#6366F1',
  600: '#4F46E5',
  700: '#4338CA',
  800: '#3730A3',
  900: '#312E81',
};

/** Neutral ramp. Surfaces, borders, and text tiers all come from here. */
export const neutral = {
  50: '#F8FAFC',
  100: '#F1F5F9',
  200: '#E2E8F0',
  300: '#CBD5E1',
  400: '#94A3B8',
  500: '#64748B',
  600: '#475569',
  700: '#334155',
  800: '#1E293B',
  900: '#0F172A',
  950: '#020617',
};

/**
 * Semantic colours.
 *
 * Each has a `main` for the element itself and a `soft` background for chips and
 * banners. Deriving the soft variant with MUI's `alpha()` at render time is the
 * common alternative, but a fixed value keeps contrast predictable across both
 * colour schemes instead of depending on whatever sits behind it.
 */
export const semantic = {
  success: { main: '#10B981', dark: '#059669', softLight: '#D1FAE5', softDark: '#064E3B' },
  warning: { main: '#F59E0B', dark: '#D97706', softLight: '#FEF3C7', softDark: '#78350F' },
  error: { main: '#EF4444', dark: '#DC2626', softLight: '#FEE2E2', softDark: '#7F1D1D' },
  info: { main: '#3B82F6', dark: '#2563EB', softLight: '#DBEAFE', softDark: '#1E3A8A' },
};

/**
 * Task and project priority colours.
 *
 * Defined once here so a priority chip on the board, a badge in a list, and a
 * bar in the dashboard chart cannot drift apart.
 */
export const priorityColors = {
  low: neutral[400],
  medium: semantic.info.main,
  high: semantic.warning.main,
  critical: semantic.error.main,
};

/**
 * Corner radius, in pixels.
 *
 * 8px as the base is deliberate: MUI's default 4px reads as dated, while the
 * 16px+ of consumer apps undermines the density a work tool needs.
 */
export const radius = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  full: 9999,
};

/**
 * Layout constants shared by the shell and the components that must avoid it.
 *
 * Exported rather than hardcoded because several places need to agree: the
 * drawer sets its own width, the main content offsets by it, and sticky headers
 * position against the top bar. Three literals that must match is three chances
 * to be wrong.
 */
export const layout = {
  sidebarWidth: 260,
  sidebarCollapsedWidth: 72,
  topBarHeight: 64,
};

/**
 * Shadows.
 *
 * Modern SaaS interfaces separate surfaces with a hairline border and a very
 * soft shadow, not the pronounced drop shadows of Material Design 2. These are
 * deliberately subtle -- on dark backgrounds a shadow is nearly invisible
 * anyway, which is why the dark scheme leans on borders instead.
 */
export const elevation = {
  xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
};
