import { createSlice } from '@reduxjs/toolkit';

const SIDEBAR_STORAGE_KEY = 'teamsync-sidebar-collapsed';

/**
 * Reads the persisted sidebar preference.
 *
 * Wrapped in try/catch because localStorage throws in Safari private mode and
 * when a user blocks storage. A failed preference read must degrade to a default,
 * never crash the app before it renders.
 *
 * @returns {boolean}
 */
function readCollapsedPreference() {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * UI state that genuinely belongs in a global store.
 *
 * WHY THIS IS IN REDUX AND MOST UI STATE IS NOT
 * ---------------------------------------------
 * The common anti-pattern is putting every `useState` into Redux "for
 * consistency", which turns a global store into a dumping ground and makes every
 * dropdown toggle a dispatched action.
 *
 * The test is whether the state is needed by components that are not in a
 * parent-child relationship. Sidebar collapse qualifies: the sidebar renders it,
 * the top bar's toggle button mutates it, and the main content area must offset
 * its own width by it. Those three sit in different branches of the tree, so
 * lifting it to a common ancestor would mean prop-drilling through the shell.
 *
 * A modal's open/closed state does NOT qualify -- it stays in the component.
 */
const uiSlice = createSlice({
  name: 'ui',

  initialState: {
    // Desktop: a narrow icon-only rail rather than the full sidebar.
    sidebarCollapsed: readCollapsedPreference(),
    // Mobile: a temporary overlay drawer. Deliberately a SEPARATE flag -- the two
    // behave differently and conflating them means the mobile drawer reopens on
    // resize, a genuinely confusing bug.
    mobileDrawerOpen: false,
  },

  reducers: {
    toggleSidebar(state) {
      state.sidebarCollapsed = !state.sidebarCollapsed;

      // Persisting inside a reducer is technically a side effect, and purists
      // would move it to middleware. For a single synchronous localStorage write
      // with no failure path the indirection costs more than it buys; anything
      // involving the network belongs in a thunk.
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(state.sidebarCollapsed));
      } catch {
        // Preference is lost on reload. Acceptable.
      }
    },

    openMobileDrawer(state) {
      state.mobileDrawerOpen = true;
    },

    closeMobileDrawer(state) {
      state.mobileDrawerOpen = false;
    },
  },
});

export const { toggleSidebar, openMobileDrawer, closeMobileDrawer } = uiSlice.actions;

/**
 * Selectors.
 *
 * Components import these rather than reaching into `state.ui.sidebarCollapsed`
 * directly. If the slice is ever restructured, only this file changes -- not the
 * twelve components that read it.
 */
export const selectSidebarCollapsed = (state) => state.ui.sidebarCollapsed;
export const selectMobileDrawerOpen = (state) => state.ui.mobileDrawerOpen;

export default uiSlice.reducer;
