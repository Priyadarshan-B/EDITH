export type NavSection = 'dashboard' | 'life' | 'agents' | 'builder' | 'consumption';
export type BuilderSubTab = 'modes' | 'desktop' | 'routines' | 'triggers' | 'workspaces' | 'mcp' | 'productivity' | 'mouse';
export type ConsumptionSubTab = 'system' | 'settings' | 'memory' | 'database' | 'security';

export type RoutingMode = 'auto' | 'offline' | 'online';

/** Which engine answered a message, as reported by the backend "route" SSE event. */
export interface RouteInfo {
  mode: 'offline_local' | 'online_cloud' | 'unavailable';
  provider: 'ollama' | 'groq' | 'gemini' | 'none';
  model: string;
  reason: string;
}

export interface RoutingStatus {
  mode: RoutingMode;
  internet: boolean;
  local_model: string | null;
  local_engine: boolean;
  manual_model: string | null;
  last_route: RouteInfo | null;
}

export type VoiceState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'muted'
  | 'disabled';

export interface HardwareInfo {
  device_name: string;
  has_cuda: boolean;
  vram_mb: number;
  total_ram_gb: number;
  available_ram_gb: number;
  cpu_cores_physical: number;
  cpu_threads_logical: number;
  ollama_available: boolean;
  recommended_profile: 'cuda_accelerated' | 'cpu_efficient';
  recommended_model: string;
  whisper_device: 'cuda' | 'cpu';
  whisper_compute: 'float16' | 'int8';
}

export interface SystemTelemetry {
  cpu_percent: number;
  ram_percent: number;
  ram_used_gb: number;
  ram_total_gb: number;
}

export interface DetailedTelemetry {
  cpu: {
    total_percent: number;
    per_cpu_percent: number[];
    cores_physical: number;
    threads_logical: number;
    frequency_mhz: number;
  };
  memory: {
    total_gb: number;
    available_gb: number;
    used_gb: number;
    percent: number;
  };
  disk: {
    total_gb: number;
    free_gb: number;
    used_gb: number;
    percent: number;
  };
  battery: {
    has_battery: boolean;
    percent: number;
    power_plugged: boolean;
  };
}

export interface HealthResponse {
  status: string;
  name: string;
  version: string;
  environment: string;
  hardware: HardwareInfo;
  models: {
    primary_provider: string;
    active_model?: string;
    routing_model: string;
    complex_model: string;
    routing_mode?: RoutingMode;
    local_engine?: boolean;
    internet?: boolean;
  };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  timestamp: number;
  modelUsed?: string;
  isStreaming?: boolean;
  route?: RouteInfo;
  /** True when the message is a gentle system notice (e.g. connection trouble), not a model reply. */
  isNotice?: boolean;
}

export interface ConversationItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model_used?: string;
  created_at: string;
}

export interface ModelInfo {
  name: string;
  description: string;
  type?: string;
  provider?: string;
  installed?: boolean;
  available?: boolean;
}

export interface AvailableModelsResponse {
  active_model: string;
  active_provider: string;
  installed_local_models: string[];
  suggested_local_models: ModelInfo[];
  cloud_models: ModelInfo[];
  hardware_mode: string;
  manual_override?: boolean;
  routing_mode?: RoutingMode;
  internet?: boolean;
  local_engine?: boolean;
}

export interface PendingActionItem {
  action_id: string;
  tool_name: string;
  risk_tier: string;
  parameters: Record<string, any>;
  description: string;
  requires_gui_modal: boolean;
  requires_voice_confirmation: boolean;
  confirmation_phrase?: string;
  created_at: number;
}

export interface AuditLogItem {
  id: string;
  action_name: string;
  risk_tier: string;
  authorization_mode: string;
  parameters: Record<string, any>;
  status: string;
  executed_at: string;
}

export interface UserFactItem {
  id: string;
  category: string;
  fact_content: string;
  confidence_score: number;
  created_at: string;
  last_verified: string;
}

export interface SemanticQueryResultItem {
  id: string;
  content: string;
  category: string;
  confidence: number;
  distance: number;
}

export interface TaskItem {
  id: string;
  title: string;
  description?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  due_date?: string;
  created_at: string;
  completed_at?: string;
}

export interface ReminderItem {
  id: string;
  task_id?: string;
  message: string;
  trigger_at: string;
  is_acknowledged: boolean;
  created_at: string;
}

export interface DailyBriefingItem {
  generated_at: string;
  total_tasks: number;
  pending_tasks: number;
  completed_tasks: number;
  high_priority_tasks: TaskItem[];
  upcoming_reminders: ReminderItem[];
  spoken_summary: string;
}

export interface VoicePackInfo {
  id: string;
  name: string;
  locale: string;
  accent: string;
  description: string;
}

export type SttProvider = 'auto' | 'groq' | 'local';
export type LocalSttModel = 'tiny.en' | 'base.en' | 'small.en';
export type TtsEngine = 'device' | 'neural';

export interface VoicePacksResponse {
  active_voice: string;
  rate: number;
  stt_provider?: SttProvider;
  local_stt_model?: LocalSttModel;
  tts_engine?: TtsEngine;
  groq_stt_available?: boolean;
  groq_stt_model?: string;
  packs: VoicePackInfo[];
}

export interface VirtualMouseStatus {
  enabled: boolean;
  running: boolean;
  engine?: string;
  camera_index: number;
  sensitivity: number;
  smoothing?: number;
  deadzone?: number;
  scroll_speed?: number;
  drag_enabled?: boolean;
  mirror?: boolean;
  gesture: string;
  preview_available: boolean;
  last_error?: string | null;
}

export interface WorkspaceInfo {
  name: string;
  path: string;
  is_active: boolean;
  is_git: boolean;
  is_edith_root?: boolean;
}

export interface WorkspacesResponse {
  projects_root: string;
  edith_root?: string;
  active_workspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
}

export interface MCPToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, any>;
}

export interface MCPServerInfo {
  id: string;
  name: string;
  category: string;
  description: string;
  command: string;
  args: string[];
  env_keys: string[];
  enabled: boolean;
  status: string;
  error?: string | null;
  setup_hint: string;
  tools: MCPToolSchema[];
}

export interface AntigravityBuildJob {
  build_id: string;
  prompt: string;
  workspace_path: string;
  status: 'running' | 'completed' | 'failed';
  engine?: string;
  created_at: number;
  completed_at?: number | null;
  events: {type: string; content: string; ts: number}[];
  output_text: string;
  error?: string | null;
}

export interface ReasoningTraceItem {
  id: string;
  timestamp: string;
  time_label: string;
  stage: string;
  status: 'active' | 'completed' | 'error' | 'info' | string;
  title: string;
  detail?: string | null;
}

export interface DashboardOverview {
  range: 'today' | '7d' | '30d';
  query_ms: number;
  active_core: {
    name: string;
    model: string;
    provider: string;
    status: string;
    success_rate: number | null;
    success_delta: string | null;
    avg_response_sec: number | null;
    requests: number;
    description: string;
    is_live: boolean;
  };
  subsystems: {
    id: string;
    name: string;
    status: 'RUNNING' | 'IDLED' | 'FAILED';
    description: string;
  }[];
  usage: {
    series: {label: string; value: number}[];
    tokens_total: number;
    tokens_today?: number;
    messages_today?: number;
    tokens_local?: number;
    tokens_cloud?: number;
    local_messages?: number;
    cloud_messages?: number;
    avg_tokens_per_msg?: number;
    tokens_delta: string;
    tasks_total: number;
    tasks_completed: number;
    error_rate: number;
  };
  agent_health: {
    id: string;
    agent: string;
    status: 'RUNNING' | 'IDLED' | 'FAILED';
    success_rate: number | null;
    requests: number;
    response_sec: number | null;
    cost: number;
  }[];
  reasoning_trace: ReasoningTraceItem[];
  memory_snapshot: {
    title: string;
    total_facts: number;
    summary: string;
    top_facts: {
      id: string;
      category: string;
      content: string;
      confidence: number;
    }[];
  };
}

export interface RoutineItem {
  id: string;
  name: string;
  description: string;
  steps: string[];
  schedule_time: string | null;
  schedule_days: string[];
  enabled: boolean;
  created_at: string;
  last_run: string | null;
  last_status: 'completed' | 'partial' | 'failed' | null;
  running?: boolean;
}

export interface RoutineStepResult {
  step: string;
  tool?: string;
  status: string;
  summary: string;
}

export interface RoutineRunResult {
  status: 'completed' | 'partial' | 'failed' | 'error';
  routine?: string;
  message: string;
  results?: RoutineStepResult[];
}

export interface QuickCommandResult {
  status: string;
  message?: string;
  summary?: string;
  tool_name?: string;
  prompt?: string;
}
