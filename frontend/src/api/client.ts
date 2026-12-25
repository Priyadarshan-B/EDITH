import {
  AntigravityBuildJob,
  AuditLogItem,
  AvailableModelsResponse,
  ConversationItem,
  DailyBriefingItem,
  DashboardOverview,
  DetailedTelemetry,
  HealthResponse,
  MCPServerInfo,
  PendingActionItem,
  ReasoningTraceItem,
  QuickCommandResult,
  ReminderItem,
  RoutineItem,
  RoutineRunResult,
  RouteInfo,
  RoutingMode,
  RoutingStatus,
  SemanticQueryResultItem,
  StoredMessage,
  TaskItem,
  UserFactItem,
  VirtualMouseStatus,
  VoicePacksResponse,
  WorkspacesResponse,
  WorkspaceInfo,
} from '../types';
import {getApiBase, getAuthToken} from './config';

/**
 * Friendly, calm wording for chat failures. Users never see raw HTTP codes.
 *  -1 = network unreachable, -2 = timeout, 0 = server-side stream problem, >=400 = HTTP status
 */
export function softChatError(status: number): string {
  if (status === -1) {
    return "I can't reach my server right now. Please check that the EDITH backend is running and that this device is on the same network, then try again.";
  }
  if (status === -2) {
    return 'That took longer than expected, so I stopped waiting. Mind asking me again?';
  }
  if (status === 401 || status === 403) {
    return "I couldn't sign in to my server. Please check the access token in Server Settings.";
  }
  if (status === 404) {
    return 'My server seems to be an older version that does not know this request yet. Restarting the backend should fix it.';
  }
  if (status >= 500 || status === 0) {
    return 'Something went wrong on my side while answering. I have noted it, and you can try again in a moment.';
  }
  return 'I could not finish that reply. Please try again.';
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class ApiClient {
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const token = getAuthToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = 15000,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${getApiBase()}${path}`, {
        ...init,
        headers: {
          ...this.getHeaders(),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = res.statusText || `HTTP ${res.status}`;
        try {
          const body = await res.json();
          if (body?.detail) detail = String(body.detail);
        } catch {}
        throw new ApiError(detail, res.status);
      }

      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  // --- Health & Dashboard ---
  checkHealth(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/health', {}, 4500);
  }

  getDashboardOverview(
    range: 'today' | '7d' | '30d' = 'today',
  ): Promise<DashboardOverview> {
    return this.request<DashboardOverview>(
      `/api/v1/dashboard/overview?range=${range}`,
    );
  }

  getReasoningTrace(limit = 20): Promise<ReasoningTraceItem[]> {
    return this.request<ReasoningTraceItem[]>(
      `/api/v1/dashboard/trace?limit=${limit}`,
    );
  }

  // --- System ---
  getTelemetry(): Promise<DetailedTelemetry> {
    return this.request<DetailedTelemetry>('/api/v1/system/telemetry');
  }

  async getOperatorProfile(): Promise<{name: string; title: string}> {
    try {
      return await this.request<{name: string; title: string}>(
        '/api/v1/system/profile',
        {},
        4000,
      );
    } catch {
      return {name: 'Boss', title: 'Boss'};
    }
  }

  getNetworkInfo(): Promise<{
    host: string;
    port: number;
    local_url: string;
    lan_ip: string;
    mobile_url: string;
  }> {
    return this.request('/api/v1/system/network');
  }

  getBootLogs(limit = 35): Promise<{
    backend_ready: boolean;
    voice_ready: boolean;
    logs: string[];
  }> {
    return this.request(`/api/v1/system/boot-logs?limit=${limit}`, {}, 3500);
  }

  // --- Models & Chat ---
  getModels(): Promise<AvailableModelsResponse> {
    return this.request<AvailableModelsResponse>('/api/v1/chat/models');
  }

  switchModel(modelName: string, provider?: string): Promise<any> {
    return this.request('/api/v1/chat/models/switch', {
      method: 'POST',
      body: JSON.stringify({model_name: modelName, provider}),
    });
  }

  getConversations(limit = 30, offset = 0): Promise<ConversationItem[]> {
    return this.request<ConversationItem[]>(
      `/api/v1/chat/conversations?limit=${limit}&offset=${offset}`,
    );
  }

  createConversation(title?: string): Promise<ConversationItem> {
    return this.request<ConversationItem>('/api/v1/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({title: title || 'New Conversation'}),
    });
  }

  getConversationMessages(conversationId: string): Promise<StoredMessage[]> {
    return this.request<StoredMessage[]>(
      `/api/v1/chat/conversations/${conversationId}`,
    );
  }

  deleteConversation(conversationId: string): Promise<void> {
    return this.request<void>(`/api/v1/chat/conversations/${conversationId}`, {
      method: 'DELETE',
    });
  }

  /**
   * Cross-platform SSE streaming via XMLHttpRequest incremental responseText slicing
   * (works reliably on Hermes Android, iOS, and Windows without ReadableStream polyfills).
   */
  streamChat(
    messages: {role: string; content: string}[],
    conversationId: string | null,
    onStart: (convId: string, msgId: string, model: string) => void,
    onToken: (token: string) => void,
    onDone: (convId: string, spokenText?: string, speechMode?: 'summary' | 'full') => void,
    onError: (error: string) => void,
    onRoute?: (route: RouteInfo) => void,
    /** Extra events: {type:'status', text, speak} while working, {type:'life', kind} after a tracker change. */
    onEvent?: (event: {type: string; [key: string]: any}) => void,
    source: 'chat' | 'voice' = 'chat',
  ): () => void {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${getApiBase()}/api/v1/chat/stream`);

    const headers = this.getHeaders();
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));

    let processedLen = 0;
    let lineBuffer = '';
    let finished = false;

    const processChunk = (chunk: string) => {
      lineBuffer += chunk;
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() || '';

      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('data: ')) continue;
        const dataStr = trimmed.slice(6);
        if (!dataStr) continue;
        try {
          const event = JSON.parse(dataStr);
          if (event.type === 'start') {
            onStart(event.conversation_id, event.message_id, event.model);
          } else if (event.type === 'token') {
            onToken(event.content);
          } else if (event.type === 'route') {
            onRoute?.({
              mode: event.mode,
              provider: event.provider,
              model: event.model,
              reason: event.reason,
            });
          } else if (event.type === 'done') {
            finished = true;
            onDone(event.conversation_id, event.spoken_text, event.speech_mode);
          } else if (event.type === 'error') {
            finished = true;
            onError(softChatError(0));
          } else if (event.type === 'status' || event.type === 'life') {
            onEvent?.(event);
          }
        } catch {
          // Ignore malformed partial SSE frame
        }
      }
    };

    xhr.onprogress = () => {
      const text = xhr.responseText || '';
      if (text.length > processedLen) {
        const delta = text.slice(processedLen);
        processedLen = text.length;
        processChunk(delta);
      }
    };

    xhr.onload = () => {
      const text = xhr.responseText || '';
      if (text.length > processedLen) {
        const delta = text.slice(processedLen);
        processedLen = text.length;
        processChunk(delta + '\n');
      }
      if (xhr.status >= 400) {
        finished = true;
        onError(softChatError(xhr.status));
        return;
      }
      if (!finished) {
        onDone(conversationId || '');
      }
    };

    xhr.onerror = () => {
      if (finished) return;
      finished = true;
      onError(softChatError(-1));
    };
    // A dead connection should not leave the chat spinning forever.
    xhr.timeout = 180000;
    xhr.ontimeout = () => {
      if (finished) return;
      finished = true;
      onError(softChatError(-2));
    };

    xhr.send(
      JSON.stringify({
        conversation_id: conversationId,
        messages,
        source,
      }),
    );

    return () => {
      try {
        xhr.abort();
      } catch {}
    };
  }

  // --- Smart LLM routing (offline local vs online cloud) ---
  getRouting(): Promise<RoutingStatus> {
    return this.request<RoutingStatus>('/api/v1/chat/routing', {}, 6000);
  }

  setRouting(mode: RoutingMode): Promise<RoutingStatus> {
    return this.request<RoutingStatus>('/api/v1/chat/routing', {
      method: 'POST',
      body: JSON.stringify({mode}),
    });
  }

  // --- Automation: routines & quick PC commands ---
  getRoutines(): Promise<RoutineItem[]> {
    return this.request<RoutineItem[]>('/api/v1/automation/routines');
  }

  createRoutine(body: {
    name: string;
    description?: string;
    steps: string[];
    schedule_time?: string | null;
    schedule_days?: string[] | null;
  }): Promise<RoutineItem> {
    return this.request<RoutineItem>('/api/v1/automation/routines', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateRoutine(id: string, patch: Partial<RoutineItem>): Promise<RoutineItem> {
    return this.request<RoutineItem>(`/api/v1/automation/routines/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  deleteRoutine(id: string): Promise<void> {
    return this.request<void>(`/api/v1/automation/routines/${id}`, {method: 'DELETE'});
  }

  runRoutine(id: string): Promise<RoutineRunResult> {
    return this.request<RoutineRunResult>(
      `/api/v1/automation/routines/${id}/run`,
      {method: 'POST'},
      180000,
    );
  }

  quickCommand(command: string): Promise<QuickCommandResult> {
    return this.request<QuickCommandResult>(
      '/api/v1/automation/quick',
      {method: 'POST', body: JSON.stringify({command})},
      30000,
    );
  }

  // --- Security & Actions ---
  getPendingActions(): Promise<PendingActionItem[]> {
    return this.request<PendingActionItem[]>('/api/v1/actions/pending');
  }

  authorizeAction(actionId: string): Promise<any> {
    return this.request(`/api/v1/actions/authorize/${actionId}`, {
      method: 'POST',
    });
  }

  denyAction(actionId: string): Promise<any> {
    return this.request(`/api/v1/actions/deny/${actionId}`, {
      method: 'POST',
    });
  }

  getAuditLogs(limit = 50): Promise<AuditLogItem[]> {
    return this.request<AuditLogItem[]>(`/api/v1/actions/audit?limit=${limit}`);
  }

  executeTool(toolName: string, parameters: Record<string, any>): Promise<any> {
    return this.request('/api/v1/actions/execute', {
      method: 'POST',
      body: JSON.stringify({tool_name: toolName, parameters}),
    });
  }

  // --- Memory & Continuous Learning ---
  getFacts(category?: string): Promise<UserFactItem[]> {
    const qs = category ? `?category=${encodeURIComponent(category)}` : '';
    return this.request<UserFactItem[]>(`/api/v1/memory/facts${qs}`);
  }

  createFact(
    factContent: string,
    category = 'preference',
    confidence = 1.0,
  ): Promise<UserFactItem> {
    return this.request<UserFactItem>('/api/v1/memory/facts', {
      method: 'POST',
      body: JSON.stringify({
        fact_content: factContent,
        category,
        confidence_score: confidence,
      }),
    });
  }

  deleteFact(factId: string): Promise<void> {
    return this.request<void>(`/api/v1/memory/facts/${factId}`, {
      method: 'DELETE',
    });
  }

  queryMemory(query: string, limit = 5): Promise<SemanticQueryResultItem[]> {
    return this.request<SemanticQueryResultItem[]>('/api/v1/memory/query', {
      method: 'POST',
      body: JSON.stringify({query, limit}),
    });
  }

  getTrainingStatus(): Promise<any> {
    return this.request('/api/v1/training/status');
  }

  toggleContinuousTraining(enabled: boolean): Promise<{status: string; enabled: boolean}> {
    return this.request('/api/v1/training/toggle', {
      method: 'POST',
      body: JSON.stringify({enabled}),
    });
  }

  runPersonalizationNow(): Promise<any> {
    return this.request('/api/v1/training/run', {method: 'POST'});
  }

  // --- Productivity ---
  getTasks(status?: string, priority?: string): Promise<TaskItem[]> {
    const params: string[] = [];
    if (status) params.push(`status=${encodeURIComponent(status)}`);
    if (priority) params.push(`priority=${encodeURIComponent(priority)}`);
    const qs = params.length ? `?${params.join('&')}` : '';
    return this.request<TaskItem[]>(`/api/v1/productivity/tasks${qs}`);
  }

  createTask(
    title: string,
    description?: string,
    priority = 'medium',
    dueDate?: string,
  ): Promise<TaskItem> {
    return this.request<TaskItem>('/api/v1/productivity/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description,
        priority,
        due_date: dueDate,
      }),
    });
  }

  updateTask(
    taskId: string,
    updates: Partial<{title: string; description: string; status: string; priority: string}>,
  ): Promise<TaskItem> {
    return this.request<TaskItem>(`/api/v1/productivity/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  }

  deleteTask(taskId: string): Promise<void> {
    return this.request<void>(`/api/v1/productivity/tasks/${taskId}`, {
      method: 'DELETE',
    });
  }

  getReminders(): Promise<ReminderItem[]> {
    return this.request<ReminderItem[]>('/api/v1/productivity/reminders');
  }

  createReminder(message: string, triggerAt: string, taskId?: string): Promise<ReminderItem> {
    return this.request<ReminderItem>('/api/v1/productivity/reminders', {
      method: 'POST',
      body: JSON.stringify({message, trigger_at: triggerAt, task_id: taskId}),
    });
  }

  deleteReminder(reminderId: string): Promise<void> {
    return this.request<void>(`/api/v1/productivity/reminders/${reminderId}`, {
      method: 'DELETE',
    });
  }

  getDailyBriefing(): Promise<DailyBriefingItem> {
    return this.request<DailyBriefingItem>('/api/v1/productivity/daily-summary');
  }

  // --- Database Explorer ---
  getDatabaseInfo(): Promise<{
    path: string;
    exists: boolean;
    size_bytes: number;
    size_kb: number;
    tables: {
      name: string;
      row_count: number;
      columns: {cid: number; name: string; type: string; pk: boolean}[];
    }[];
  }> {
    return this.request('/api/v1/database/info');
  }

  getTableData(
    tableName: string,
    limit = 25,
    offset = 0,
    search?: string,
    sortCol?: string,
    sortDir: 'asc' | 'desc' = 'desc',
  ): Promise<{
    table: string;
    total_rows: number;
    limit: number;
    offset: number;
    columns: {cid: number; name: string; type: string; pk: boolean}[];
    rows: Record<string, any>[];
  }> {
    const parts = [`limit=${limit}`, `offset=${offset}`, `sort_dir=${sortDir}`];
    if (search && search.trim()) parts.push(`search=${encodeURIComponent(search.trim())}`);
    if (sortCol) parts.push(`sort_col=${encodeURIComponent(sortCol)}`);
    return this.request(`/api/v1/database/table/${tableName}?${parts.join('&')}`);
  }

  // --- Voice ---
  getVoicePacks(): Promise<VoicePacksResponse> {
    return this.request<VoicePacksResponse>('/api/v1/voice/packs');
  }

  updateVoiceSettings(
    activeVoice?: string,
    rate?: number,
    extra?: {
      stt_provider?: 'auto' | 'groq' | 'local';
      local_stt_model?: 'tiny.en' | 'base.en' | 'small.en';
      tts_engine?: 'device' | 'neural';
    },
  ): Promise<{
    active_voice: string;
    rate: number;
    stt_provider?: 'auto' | 'groq' | 'local';
    local_stt_model?: 'tiny.en' | 'base.en' | 'small.en';
    tts_engine?: 'device' | 'neural';
    groq_stt_available?: boolean;
    groq_stt_model?: string;
  }> {
    return this.request('/api/v1/voice/settings', {
      method: 'POST',
      body: JSON.stringify({active_voice: activeVoice, rate, ...(extra || {})}),
    });
  }

  // --- Vision / Virtual Mouse ---
  getVirtualMouseStatus(): Promise<VirtualMouseStatus> {
    return this.request<VirtualMouseStatus>('/api/v1/vision/mouse/status');
  }

  toggleVirtualMouse(
    enabled: boolean,
    cameraIndex = 0,
    sensitivity = 1.25,
  ): Promise<VirtualMouseStatus> {
    return this.request<VirtualMouseStatus>('/api/v1/vision/mouse/toggle', {
      method: 'POST',
      body: JSON.stringify({enabled, camera_index: cameraIndex, sensitivity}),
    });
  }

  configureVirtualMouse(patch: Partial<VirtualMouseStatus>): Promise<VirtualMouseStatus> {
    return this.request<VirtualMouseStatus>('/api/v1/vision/mouse/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
  }

  sendVirtualMouseEvent(payload: Record<string, any>): Promise<{ok: boolean}> {
    return this.request('/api/v1/vision/mouse/event', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // --- MCP Hub ---
  getMCPServers(): Promise<{servers: MCPServerInfo[]}> {
    return this.request('/api/v1/mcp/servers');
  }

  toggleMCPServer(serverId: string, enabled: boolean): Promise<MCPServerInfo> {
    return this.request(`/api/v1/mcp/servers/${encodeURIComponent(serverId)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({enabled}),
    });
  }

  callMCPTool(
    serverId: string,
    toolName: string,
    args: Record<string, any> = {},
  ): Promise<{server_id: string; tool_name: string; is_error: boolean; output: string}> {
    return this.request('/api/v1/mcp/tools/call', {
      method: 'POST',
      body: JSON.stringify({server_id: serverId, tool_name: toolName, arguments: args}),
    });
  }

  // --- Workspaces & Antigravity Builder ---
  getWorkspaces(): Promise<WorkspacesResponse> {
    return this.request<WorkspacesResponse>('/api/v1/workspaces');
  }

  selectWorkspace(path: string, createIfMissing = false): Promise<{active_workspace: WorkspaceInfo}> {
    return this.request('/api/v1/workspaces/select', {
      method: 'POST',
      body: JSON.stringify({path, create_if_missing: createIfMissing}),
    });
  }

  createWorkspace(name: string, template = 'empty'): Promise<{active_workspace: WorkspaceInfo}> {
    return this.request('/api/v1/workspaces/create', {
      method: 'POST',
      body: JSON.stringify({name, template}),
    });
  }

  openWorkspaceInEditor(path?: string, editor = 'antigravity'): Promise<{opened: boolean; editor: string; path: string}> {
    return this.request('/api/v1/workspaces/open', {
      method: 'POST',
      body: JSON.stringify({path, editor}),
    });
  }

  startAntigravityBuild(prompt: string, workspacePath?: string): Promise<AntigravityBuildJob> {
    return this.request<AntigravityBuildJob>('/api/v1/antigravity/build', {
      method: 'POST',
      body: JSON.stringify({prompt, workspace_path: workspacePath}),
    });
  }

  getAntigravityBuilds(): Promise<{builds: AntigravityBuildJob[]}> {
    return this.request('/api/v1/antigravity/builds');
  }
}

export const api = new ApiClient();
