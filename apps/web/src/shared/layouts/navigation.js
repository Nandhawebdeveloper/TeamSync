import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import ChatIcon from '@mui/icons-material/ForumOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import FilesIcon from '@mui/icons-material/InsertDriveFileOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';

import { paths } from '@/routes/paths.js';

/**
 * Sidebar navigation, declared as data rather than JSX.
 *
 * Keeping this as an array means the sidebar component is a single `.map()` with
 * no per-item markup, so adding a section is a one-line change that cannot
 * accidentally differ in styling from its neighbours. It also makes the nav
 * filterable by role later -- Module 1 adds a `requiredRole` field and the
 * sidebar filters on it, with no change to the rendering code.
 */
export const navigationSections = [
  {
    id: 'main',
    label: null, // No heading for the first group.
    items: [
      { label: 'Dashboard', path: paths.dashboard, icon: DashboardIcon },
      { label: 'Projects', path: paths.projects, icon: FolderIcon },
      { label: 'Chat', path: paths.chat, icon: ChatIcon },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { label: 'Activity', path: paths.activity, icon: TimelineIcon },
      { label: 'Files', path: paths.files, icon: FilesIcon },
    ],
  },
  {
    id: 'account',
    label: 'Account',
    items: [
      { label: 'Profile', path: paths.profile, icon: PersonIcon },
      { label: 'Settings', path: paths.settings, icon: SettingsIcon },
    ],
  },
];

export default navigationSections;
