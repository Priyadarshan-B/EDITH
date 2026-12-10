import {QueryClient} from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

export const queryKeys = {
  health: ['health'] as const,
  dashboard: (range: 'today' | '7d' | '30d') => ['dashboard', range] as const,
  trace: ['dashboard', 'trace'] as const,
  models: ['models'] as const,
  conversations: ['conversations'] as const,
  messages: (id: string) => ['messages', id] as const,
  tasks: (status?: string) => ['tasks', status || 'all'] as const,
  reminders: ['reminders'] as const,
  workspaces: ['workspaces'] as const,
  builds: ['antigravity-builds'] as const,
  mcpServers: ['mcp-servers'] as const,
  virtualMouse: ['virtual-mouse'] as const,
  telemetry: ['system-telemetry'] as const,
  facts: (category?: string) => ['facts', category || 'all'] as const,
  training: ['training-status'] as const,
  databaseInfo: ['database-info'] as const,
  tableData: (table: string, offset: number, search: string) =>
    ['table-data', table, offset, search] as const,
  auditLogs: ['audit-logs'] as const,
};
