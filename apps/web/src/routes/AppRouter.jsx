import { lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import AppShell from '@/shared/layouts/AppShell.jsx';
import { paths } from './paths.js';

/**
 * Route definitions with code splitting.
 *
 * WHY React.lazy AT THE ROUTE LEVEL
 * ---------------------------------
 * Without it, Vite produces one bundle containing every page. A user opening the
 * login screen downloads the Kanban board, the chat client, and the file
 * uploader before they can type a password. As the app grows, first paint gets
 * slower for everyone even though most users touch three screens.
 *
 * `lazy()` makes each route its own chunk, fetched on first navigation. The route
 * boundary is the right granularity: it maps exactly onto what the user is about
 * to see, and Suspense in AppShell already provides the loading state.
 *
 * Going finer (lazy-loading individual components) usually backfires -- dozens of
 * tiny requests cost more in round trips than they save in bytes.
 *
 * Note the `.then()` on named exports: `lazy()` requires a module with a DEFAULT
 * export, so a named one has to be remapped. Forgetting this produces a
 * confusing "Element type is invalid" error at runtime rather than at build time.
 */
const DashboardPage = lazy(() => import('@/features/dashboard/pages/DashboardPage.jsx'));

const ProjectsPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.ProjectsPage })),
);
const BoardPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.BoardPage })),
);
const ChatPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.ChatPage })),
);
const ActivityPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.ActivityPage })),
);
const FilesPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.FilesPage })),
);
const ProfilePage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.ProfilePage })),
);
const SettingsPage = lazy(() =>
  import('@/features/misc/pages/PlaceholderPages.jsx').then((m) => ({ default: m.SettingsPage })),
);

const NotFoundPage = lazy(() => import('@/features/misc/pages/NotFoundPage.jsx'));

/**
 * The router.
 *
 * Uses the declarative `<Routes>` API rather than `createBrowserRouter`. Both are
 * fully supported in React Router 7; the data-router APIs (loaders, actions)
 * exist to solve data fetching, which we solve with Redux and RTK Query instead.
 * Adopting both would mean two competing places to define how data loads.
 *
 * Authentication guards are deliberately absent -- ProtectedRoute and
 * role-based route filtering arrive in Module 1 alongside the auth slice, rather
 * than being stubbed out with fake state now.
 */
export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Landing on '/' redirects to the dashboard. `replace` keeps it out of
            history, so the browser back button does not bounce between the two. */}
        <Route path={paths.root} element={<Navigate to={paths.dashboard} replace />} />

        {/* A layout route: AppShell renders once and <Outlet /> swaps the page.
            The sidebar and top bar therefore never unmount on navigation, which
            preserves scroll position and avoids re-running their effects. */}
        <Route element={<AppShell />}>
          <Route path={paths.dashboard} element={<DashboardPage />} />

          <Route path={paths.projects} element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<ProjectsPage />} />
          <Route path="/projects/:projectId/board" element={<BoardPage />} />

          <Route path={paths.chat} element={<ChatPage />} />
          <Route path="/chat/:conversationId" element={<ChatPage />} />

          <Route path={paths.activity} element={<ActivityPage />} />
          <Route path={paths.files} element={<FilesPage />} />

          <Route path={paths.profile} element={<ProfilePage />} />
          <Route path="/profile/:userId" element={<ProfilePage />} />

          <Route path={paths.settings} element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />

          <Route path={paths.notFound} element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default AppRouter;
