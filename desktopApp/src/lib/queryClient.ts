import { QueryClient } from '@tanstack/svelte-query';

/** The app's one query client; modules outside React read cached results from it. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      gcTime: 60_000,
      retry: 2,
      refetchOnWindowFocus: false,
    },
  },
});
