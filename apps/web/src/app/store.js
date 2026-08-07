import { configureStore } from '@reduxjs/toolkit';

import uiReducer from '@/features/ui/uiSlice.js';

/**
 * The Redux store.
 *
 * WHY REDUX TOOLKIT RATHER THAN PLAIN REDUX
 * -----------------------------------------
 * Classic Redux needed action-type constants, action creators, a switch-based
 * reducer, and immutable spread gymnastics -- roughly 40 lines to add one field.
 * RTK's `createSlice` generates the actions and types from the reducer object,
 * and bundles Immer so `state.x = y` produces an immutable update correctly.
 *
 * It also ships with sensible middleware enabled by default, including the two
 * development checks below that catch the mistakes Redux is famous for.
 *
 * WHAT BELONGS HERE
 * -----------------
 * Server data is NOT automatically a fit for Redux. Caching, refetching, and
 * invalidation are a different problem from client state, and hand-rolling them
 * in slices is how Redux codebases become unmanageable. From Module 2 onward we
 * use RTK Query -- part of this same package -- for server data, and keep plain
 * slices for genuinely client-side state like auth session and UI preferences.
 */
export const store = configureStore({
  reducer: {
    ui: uiReducer,
    // Added as modules land:
    //   auth: authReducer,           // Module 1
    //   [api.reducerPath]: api.reducer, // Module 2 (RTK Query)
  },

  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      /**
       * Throws if a reducer mutates state outside Immer's draft, or if a
       * non-serialisable value (a Date, a Map, a Promise, a class instance) is
       * put in the store.
       *
       * The serialisability rule is not pedantry: non-serialisable values break
       * time-travel debugging, state persistence, and SSR hydration -- and the
       * failure is silent and much later. Both checks are automatically disabled
       * in production builds, so they cost nothing to ship.
       */
      immutableCheck: true,
      serializableCheck: true,
    }),

  // Redux DevTools, off in production so internal state is not inspectable on a
  // deployed site.
  devTools: import.meta.env.DEV,
});

export default store;
