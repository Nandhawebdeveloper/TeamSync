import { Box } from '@mui/material';

import ModulePlaceholder from '@/shared/components/ModulePlaceholder.jsx';
import PageHeader from '@/shared/components/PageHeader.jsx';

/**
 * Scaffolded routes awaiting their module.
 *
 * Grouped in one file ON PURPOSE while they are placeholders. Eight separate
 * files each containing six lines is churn: every one becomes its own feature
 * folder when the module that owns it is built, and splitting them now would
 * mean creating directories we immediately restructure.
 *
 * Each is exported separately so the router's lazy() calls do not change when
 * they move.
 */

function Placeholder({ title, description, module, features }) {
  return (
    <Box>
      <PageHeader title={title} description={description} />
      <ModulePlaceholder module={module} title={title} features={features} />
    </Box>
  );
}

export function ProjectsPage() {
  return (
    <Placeholder
      title="Projects"
      description="Every project in this workspace."
      module="Module 3"
      features={['Create project', 'Filters', 'Members', 'Status and priority']}
    />
  );
}

export function BoardPage() {
  return (
    <Placeholder
      title="Board"
      description="Kanban board for this project."
      module="Module 5"
      features={['Drag and drop', 'Fractional ranking', 'Optimistic updates', 'WIP limits']}
    />
  );
}

export function ChatPage() {
  return (
    <Placeholder
      title="Chat"
      description="Channels, project rooms, and direct messages."
      module="Module 7"
      features={['Live messaging', 'Typing indicator', 'Read receipts', 'Reactions', 'Search']}
    />
  );
}

export function ActivityPage() {
  return (
    <Placeholder
      title="Activity"
      description="Everything that has happened in this workspace."
      module="Module 8"
      features={['Append-only timeline', 'Keyset pagination', 'Filter by project']}
    />
  );
}

export function FilesPage() {
  return (
    <Placeholder
      title="Files"
      description="Documents and images shared across projects."
      module="Module 9"
      features={['Upload pipeline', 'MIME sniffing', 'Storage abstraction']}
    />
  );
}

export function ProfilePage() {
  return (
    <Placeholder
      title="Profile"
      description="Your details, skills, and recent activity."
      module="Module 10"
      features={['Avatar', 'Bio and skills', 'Statistics', 'Recent activity']}
    />
  );
}

export function SettingsPage() {
  return (
    <Placeholder
      title="Settings"
      description="Workspace configuration and members."
      module="Module 2"
      features={['Workspace settings', 'Invite members', 'Roles and permissions']}
    />
  );
}
