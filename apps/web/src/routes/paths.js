/**
 * Every route path in the application, in one place.
 *
 * WHY NOT JUST WRITE THE STRINGS
 * ------------------------------
 * A hardcoded `navigate('/projects/' + id)` scattered across forty components
 * means renaming a route is a find-and-replace that will miss the one written as
 * a template literal. Worse, a typo produces a silent 404 at runtime rather than
 * an error at build time.
 *
 * Dynamic segments are functions so the caller cannot forget to encode the
 * parameter, and so the shape of the URL is defined exactly once.
 */
export const paths = {
  root: '/',

  // --- Public (Module 1) ---
  login: '/login',
  register: '/register',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',

  // --- Application ---
  dashboard: '/dashboard',

  projects: '/projects',
  project: (id) => `/projects/${encodeURIComponent(id)}`,
  projectBoard: (id) => `/projects/${encodeURIComponent(id)}/board`,

  chat: '/chat',
  conversation: (id) => `/chat/${encodeURIComponent(id)}`,

  activity: '/activity',
  files: '/files',

  profile: '/profile',
  userProfile: (id) => `/profile/${encodeURIComponent(id)}`,

  settings: '/settings',
  workspaceSettings: '/settings/workspace',
  members: '/settings/members',

  notFound: '*',
};

export default paths;
