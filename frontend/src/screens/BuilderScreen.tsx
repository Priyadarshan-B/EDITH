import React, {useEffect, useMemo, useState} from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Check,
  CheckSquare,
  ExternalLink,
  FolderGit2,
  FolderTree,
  GitBranch,
  Hammer,
  MousePointer2,
  Play,
  Plug,
  Plus,
  Radar,
  Trash2,
  Zap,
  Rocket,
  MonitorSmartphone,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {api} from '../api/client';
import {queryKeys} from '../api/queryClient';
import {useSystemStore} from '../stores/systemStore';
import {BuilderSubTab} from '../types';
import {GlassCard} from '../components/ui/GlassCard';
import {StatusBadge} from '../components/ui/StatusBadge';
import {VirtualMousePad} from '../components/builders/VirtualMousePad';
import {RoutinesPanel} from '../components/builders/RoutinesPanel';
import {ModesPanel} from '../components/builders/ModesPanel';
import {DesktopToolsPanel} from '../components/builders/DesktopToolsPanel';
import {TriggersPanel} from '../components/builders/TriggersPanel';
import {useResponsiveLayout} from '../theme/styles';

interface BuilderScreenProps {
  initialSubTab?: BuilderSubTab;
}

export const BuilderScreen: React.FC<BuilderScreenProps> = ({
  initialSubTab = 'modes',
}) => {
  const qc = useQueryClient();
  const {isMobile} = useResponsiveLayout();
  const {isConnected} = useSystemStore();
  const [subTab, setSubTab] = useState<BuilderSubTab>(initialSubTab);

  // Projects / Workspaces state
  const [newWsName, setNewWsName] = useState('');
  const [wsTemplate, setWsTemplate] = useState<'empty' | 'python' | 'node'>('empty');
  const [buildPrompt, setBuildPrompt] = useState('');
  const [expandedBuildId, setExpandedBuildId] = useState<string | null>(null);
  const [devInspectTitle, setDevInspectTitle] = useState<string | null>(null);
  const [devInspectOut, setDevInspectOut] = useState<string | null>(null);

  // Tasks & Reminders state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [taskFilter, setTaskFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [reminderMsg, setReminderMsg] = useState('');

  // MCP tool test output & Trackpad scroll lock
  const [mcpOutput, setMcpOutput] = useState<string | null>(null);
  const [scrollEnabled, setScrollEnabled] = useState(true);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const {data: wsData, refetch: refetchWs, isRefetching: wsRefetching} = useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: () => api.getWorkspaces(),
    enabled: isConnected && subTab === 'workspaces',
  });

  const {data: buildsData} = useQuery({
    queryKey: queryKeys.builds,
    queryFn: () => api.getAntigravityBuilds(),
    enabled: isConnected && subTab === 'workspaces',
    refetchInterval: 5000,
  });

  const {data: mcpData, refetch: refetchMcp, isRefetching: mcpRefetching} = useQuery({
    queryKey: queryKeys.mcpServers,
    queryFn: () => api.getMCPServers(),
    enabled: isConnected && subTab === 'mcp',
  });

  const {data: tasks = [], refetch: refetchTasks, isRefetching: tasksRefetching} = useQuery({
    queryKey: queryKeys.tasks(),
    queryFn: () => api.getTasks(),
    enabled: isConnected && subTab === 'productivity',
  });

  const {data: reminders = []} = useQuery({
    queryKey: queryKeys.reminders,
    queryFn: () => api.getReminders(),
    enabled: isConnected && subTab === 'productivity',
  });

  const {data: briefing} = useQuery({
    queryKey: ['daily-briefing'],
    queryFn: () => api.getDailyBriefing(),
    enabled: isConnected && subTab === 'productivity',
  });

  const filteredTasks = useMemo(() => {
    if (taskFilter === 'pending') {
      return tasks.filter(t => t.status !== 'completed' && t.status !== 'cancelled');
    }
    if (taskFilter === 'completed') {
      return tasks.filter(t => t.status === 'completed');
    }
    return tasks;
  }, [tasks, taskFilter]);

  const selectWs = useMutation({
    mutationFn: (path: string) => api.selectWorkspace(path),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.workspaces}),
  });

  const createWs = useMutation({
    mutationFn: (name: string) => api.createWorkspace(name, wsTemplate),
    onSuccess: () => {
      setNewWsName('');
      qc.invalidateQueries({queryKey: queryKeys.workspaces});
    },
  });

  const startBuild = useMutation({
    mutationFn: (prompt: string) =>
      api.startAntigravityBuild(prompt, wsData?.active_workspace?.path),
    onSuccess: job => {
      setBuildPrompt('');
      setExpandedBuildId(job.build_id);
      qc.invalidateQueries({queryKey: queryKeys.builds});
    },
  });

  const toggleMcp = useMutation({
    mutationFn: ({id, enabled}: {id: string; enabled: boolean}) =>
      api.toggleMCPServer(id, enabled),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.mcpServers}),
  });

  const createTask = useMutation({
    mutationFn: (title: string) =>
      api.createTask(title, undefined, taskPriority),
    onSuccess: () => {
      setTaskTitle('');
      qc.invalidateQueries({queryKey: queryKeys.tasks()});
      qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
      qc.invalidateQueries({queryKey: ['daily-briefing']});
    },
  });

  const toggleTask = useMutation({
    mutationFn: ({id, status}: {id: string; status: string}) =>
      api.updateTask(id, {
        status: status === 'completed' ? 'pending' : 'completed',
      }),
    onSuccess: () => {
      qc.invalidateQueries({queryKey: queryKeys.tasks()});
      qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
      qc.invalidateQueries({queryKey: ['daily-briefing']});
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => {
      qc.invalidateQueries({queryKey: queryKeys.tasks()});
      qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
    },
  });

  const createReminder = useMutation({
    mutationFn: (message: string) => {
      const triggerAt = new Date(Date.now() + 30 * 60_000).toISOString();
      return api.createReminder(message, triggerAt);
    },
    onSuccess: () => {
      setReminderMsg('');
      qc.invalidateQueries({queryKey: queryKeys.reminders});
    },
  });

  const deleteReminder = useMutation({
    mutationFn: (id: string) => api.deleteReminder(id),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.reminders}),
  });

  const handleInspectGit = async () => {
    setDevInspectTitle('Git Status');
    setDevInspectOut('Running git_status_inspect...');
    try {
      const res = await api.executeTool('git_status_inspect', {
        repo_path: wsData?.active_workspace?.path || '.',
      });
      setDevInspectOut(res?.summary || JSON.stringify(res?.data || res, null, 2));
    } catch (e: any) {
      setDevInspectOut(e?.message || 'Git inspection failed');
    }
  };

  const handleInspectTree = async () => {
    setDevInspectTitle('Project Directory Tree');
    setDevInspectOut('Scanning directory_tree_inspect...');
    try {
      const res = await api.executeTool('directory_tree_inspect', {
        root_dir: wsData?.active_workspace?.path || '.',
        max_depth: 3,
      });
      setDevInspectOut(res?.summary || JSON.stringify(res?.data || res, null, 2));
    } catch (e: any) {
      setDevInspectOut(e?.message || 'Directory scan failed');
    }
  };

  const handleRefresh = () => {
    if (subTab === 'workspaces') refetchWs();
    else if (subTab === 'mcp') refetchMcp();
    else if (subTab === 'productivity') refetchTasks();
  };

  const TABS: {key: BuilderSubTab; label: string; icon: any}[] = [
    {key: 'modes', label: 'Modes', icon: Rocket},
    {key: 'desktop', label: 'Desktop', icon: MonitorSmartphone},
    {key: 'routines', label: 'Routines', icon: Zap},
    {key: 'triggers', label: 'Triggers', icon: Radar},
    {key: 'workspaces', label: 'Projects', icon: FolderGit2},
    {key: 'productivity', label: 'Tasks', icon: CheckSquare},
    {key: 'mcp', label: 'MCP Hub', icon: Plug},
    {key: 'mouse', label: 'Mouse', icon: MousePointer2},
  ];

  return (
    <View style={styles.root}>
      {/* Sub-navigation bar (equal-width 4-tab bar so zero items clip on phones) */}
      <View style={styles.subBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.subBarContent, !isMobile && {flexGrow: 1}]}>
          {TABS.map(t => {
            const Icon = t.icon;
            const active = subTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setSubTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                style={[styles.subPill, isMobile && styles.subPillMobile, active && styles.subPillActive]}>
                <Icon
                  size={13}
                  color={active ? Colors.teal : Colors.textMuted}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.subPillText, isMobile && styles.subPillTextMobile, active && {color: Colors.teal}]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        scrollEnabled={scrollEnabled}
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={wsRefetching || mcpRefetching || tasksRefetching}
            onRefresh={handleRefresh}
            tintColor={Colors.teal}
          />
        }>
        {subTab === 'modes' && <ModesPanel />}
        {subTab === 'desktop' && <DesktopToolsPanel />}
        {subTab === 'routines' && <RoutinesPanel />}
        {subTab === 'triggers' && <TriggersPanel />}

        {subTab === 'workspaces' && (
          <View style={styles.sectionGap}>
            <GlassCard variant="featured" style={styles.card}>
              <Text style={Typography.h2}>Antigravity Project Builder</Text>
              <Text style={styles.muted}>
                Active Project: {wsData?.active_workspace?.name || 'EDITH'}
              </Text>
              <Text numberOfLines={2} style={styles.itemSub}>
                {wsData?.active_workspace?.path || 'Default root'}
              </Text>

              <View style={styles.actionChipsRow}>
                <Pressable onPress={handleInspectGit} style={styles.secondaryBtn}>
                  <GitBranch size={13} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Git Status</Text>
                </Pressable>
                <Pressable onPress={handleInspectTree} style={styles.secondaryBtn}>
                  <FolderTree size={13} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>File Tree</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    api.openWorkspaceInEditor(wsData?.active_workspace?.path)
                  }
                  style={styles.secondaryBtn}>
                  <ExternalLink size={13} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Open Editor</Text>
                </Pressable>
              </View>

              {devInspectOut && (
                <View style={styles.terminalCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.terminalTitle}>{devInspectTitle}</Text>
                    <Pressable onPress={() => setDevInspectOut(null)}>
                      <Text style={styles.itemSub}>Close</Text>
                    </Pressable>
                  </View>
                  <Text selectable style={styles.monoSmall}>
                    {devInspectOut}
                  </Text>
                </View>
              )}

              <View style={styles.inputRow}>
                <TextInput
                  value={buildPrompt}
                  onChangeText={setBuildPrompt}
                  placeholder="Describe feature or app to build..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable
                  onPress={() =>
                    buildPrompt.trim() && startBuild.mutate(buildPrompt.trim())
                  }
                  style={styles.primaryBtn}>
                  <Hammer size={14} color={Colors.bgBase} />
                  <Text style={styles.primaryBtnText}>Build</Text>
                </Pressable>
              </View>

              {(buildsData?.builds || []).slice(0, 5).map(b => {
                const open = expandedBuildId === b.build_id;
                return (
                  <Pressable
                    key={b.build_id}
                    onPress={() =>
                      setExpandedBuildId(open ? null : b.build_id)
                    }
                    style={styles.buildCard}>
                    <View style={styles.rowBetween}>
                      <View style={{flex: 1, minWidth: 0}}>
                        <Text numberOfLines={1} style={styles.itemTitle}>
                          {b.prompt}
                        </Text>
                        <Text numberOfLines={1} style={styles.itemSub}>
                          {b.workspace_path}
                        </Text>
                      </View>
                      <StatusBadge
                        status={
                          b.status === 'running'
                            ? 'RUNNING'
                            : b.status === 'failed'
                              ? 'FAILED'
                              : 'IDLED'
                        }
                      />
                    </View>
                    {open && (
                      <Text selectable style={styles.monoSmall}>
                        {b.error || b.output_text || 'Running build steps...'}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>
                Projects & Workspaces ({wsData?.workspaces?.length ?? 0})
              </Text>
              <View style={styles.actionChipsRow}>
                {(['empty', 'python', 'node'] as const).map(tpl => (
                  <Pressable
                    key={tpl}
                    onPress={() => setWsTemplate(tpl)}
                    style={[
                      styles.filterChip,
                      wsTemplate === tpl && styles.filterChipActive,
                    ]}>
                    <Text
                      style={[
                        styles.filterChipText,
                        wsTemplate === tpl && {color: Colors.teal},
                      ]}>
                      {tpl.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.inputRow}>
                <TextInput
                  value={newWsName}
                  onChangeText={setNewWsName}
                  placeholder="New project name..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable
                  onPress={() =>
                    newWsName.trim() && createWs.mutate(newWsName.trim())
                  }
                  style={styles.secondaryBtn}>
                  <Plus size={14} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Create</Text>
                </Pressable>
              </View>

              {(wsData?.workspaces || []).map(ws => (
                <Pressable
                  key={ws.path}
                  onPress={() => selectWs.mutate(ws.path)}
                  style={[
                    styles.itemRow,
                    ws.is_active && styles.itemRowActive,
                  ]}>
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text numberOfLines={1} style={styles.itemTitle}>
                      {ws.name} {ws.is_git ? '• git' : ''}
                    </Text>
                    <Text numberOfLines={1} style={styles.itemSub}>
                      {ws.path}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => api.openWorkspaceInEditor(ws.path)}
                    style={styles.iconBtn}>
                    <ExternalLink size={14} color={Colors.teal} />
                  </Pressable>
                </Pressable>
              ))}
            </GlassCard>
          </View>
        )}

        {subTab === 'productivity' && (
          <View style={styles.sectionGap}>
            {briefing && (
              <GlassCard variant="featured" style={styles.card}>
                <Text style={Typography.h2}>Daily Briefing</Text>
                <Text style={styles.muted}>{briefing.spoken_summary}</Text>
                <Text style={styles.itemSub}>
                  Total: {briefing.total_tasks} • Pending: {briefing.pending_tasks} • Completed:{' '}
                  {briefing.completed_tasks}
                </Text>
              </GlassCard>
            )}

            <GlassCard style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={Typography.h2}>Tasks ({filteredTasks.length})</Text>
                <View style={{flexDirection: 'row', gap: 6}}>
                  {(['all', 'pending', 'completed'] as const).map(f => (
                    <Pressable
                      key={f}
                      onPress={() => setTaskFilter(f)}
                      style={[
                        styles.filterChip,
                        taskFilter === f && styles.filterChipActive,
                      ]}>
                      <Text
                        style={[
                          styles.filterChipText,
                          taskFilter === f && {color: Colors.teal},
                        ]}>
                        {f.toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <View style={styles.actionChipsRow}>
                {(['low', 'medium', 'high', 'urgent'] as const).map(prio => (
                  <Pressable
                    key={prio}
                    onPress={() => setTaskPriority(prio)}
                    style={[
                      styles.filterChip,
                      taskPriority === prio && styles.filterChipActive,
                    ]}>
                    <Text
                      style={[
                        styles.filterChipText,
                        taskPriority === prio && {color: Colors.teal},
                      ]}>
                      {prio.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.inputRow}>
                <TextInput
                  value={taskTitle}
                  onChangeText={setTaskTitle}
                  placeholder="Add a task..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable
                  onPress={() =>
                    taskTitle.trim() && createTask.mutate(taskTitle.trim())
                  }
                  style={styles.primaryBtn}>
                  <Plus size={14} color={Colors.bgBase} />
                  <Text style={styles.primaryBtnText}>Add</Text>
                </Pressable>
              </View>

              {filteredTasks.length === 0 && (
                <Text style={styles.muted}>No tasks in this view.</Text>
              )}

              {filteredTasks.map(task => {
                const done = task.status === 'completed';
                return (
                  <View key={task.id} style={styles.itemRow}>
                    <Pressable
                      onPress={() =>
                        toggleTask.mutate({id: task.id, status: task.status})
                      }
                      style={[
                        styles.checkbox,
                        done && {
                          backgroundColor: Colors.teal,
                          borderColor: Colors.teal,
                        },
                      ]}>
                      {done && <Check size={12} color={Colors.bgBase} />}
                    </Pressable>
                    <View style={{flex: 1, minWidth: 0}}>
                      <Text
                        style={[
                          styles.itemTitle,
                          done && {
                            textDecorationLine: 'line-through',
                            color: Colors.textMuted,
                          },
                        ]}>
                        {task.title}
                      </Text>
                      <Text style={styles.itemSub}>
                        {task.priority.toUpperCase()} • {task.status}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => deleteTask.mutate(task.id)}
                      style={styles.iconBtn}>
                      <Trash2 size={14} color={Colors.textMuted} />
                    </Pressable>
                  </View>
                );
              })}
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Quick Reminders (+30m)</Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={reminderMsg}
                  onChangeText={setReminderMsg}
                  placeholder="Reminder message..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable
                  onPress={() =>
                    reminderMsg.trim() &&
                    createReminder.mutate(reminderMsg.trim())
                  }
                  style={styles.secondaryBtn}>
                  <Plus size={14} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Schedule</Text>
                </Pressable>
              </View>

              {reminders.map(rem => (
                <View key={rem.id} style={styles.itemRow}>
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text style={styles.itemTitle}>{rem.message}</Text>
                    <Text style={styles.itemSub}>
                      {new Date(rem.trigger_at).toLocaleString()}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => deleteReminder.mutate(rem.id)}
                    style={styles.iconBtn}>
                    <Trash2 size={14} color={Colors.textMuted} />
                  </Pressable>
                </View>
              ))}
            </GlassCard>
          </View>
        )}

        {subTab === 'mcp' && (
          <View style={styles.sectionGap}>
            {mcpOutput && (
              <GlassCard variant="featured" style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={Typography.h3}>MCP Tool Output</Text>
                  <Pressable onPress={() => setMcpOutput(null)}>
                    <Text style={styles.itemSub}>Clear</Text>
                  </Pressable>
                </View>
                <Text selectable style={styles.monoSmall}>
                  {mcpOutput}
                </Text>
              </GlassCard>
            )}

            {(mcpData?.servers || []).map(srv => (
              <GlassCard
                key={srv.id}
                variant={
                  srv.status === 'error'
                    ? 'danger'
                    : srv.enabled
                      ? 'featured'
                      : 'default'
                }
                style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text style={Typography.h2}>{srv.name}</Text>
                    <Text style={styles.itemSub}>
                      {srv.category} • {srv.tools?.length || 0} tools
                    </Text>
                  </View>
                  <StatusBadge
                    status={
                      srv.status === 'error'
                        ? 'FAILED'
                        : srv.enabled
                          ? 'RUNNING'
                          : 'IDLED'
                    }
                  />
                </View>

                <Text style={styles.muted}>{srv.description}</Text>
                {srv.error ? (
                  <Text style={{fontSize: 11.5, color: Colors.red}}>
                    {srv.error}
                  </Text>
                ) : null}

                {srv.tools && srv.tools.length > 0 && (
                  <View style={styles.actionChipsRow}>
                    {srv.tools.slice(0, 6).map(tool => (
                      <Pressable
                        key={tool.name}
                        onPress={async () => {
                          setMcpOutput(`Running ${srv.id}.${tool.name}...`);
                          try {
                            const out = await api.callMCPTool(
                              srv.id,
                              tool.name,
                              {},
                            );
                            setMcpOutput(out.output);
                          } catch (err: any) {
                            setMcpOutput(err?.message || 'Tool execution error');
                          }
                        }}
                        style={styles.filterChip}>
                        <Play size={10} color={Colors.teal} />
                        <Text style={styles.filterChipText}>{tool.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}

                <View style={styles.rowBetween}>
                  <Text numberOfLines={1} style={[styles.monoSmall, {flex: 1, minWidth: 0}]}>
                    {srv.command} {srv.args.join(' ')}
                  </Text>
                  <Pressable
                    onPress={() =>
                      toggleMcp.mutate({id: srv.id, enabled: !srv.enabled})
                    }
                    style={styles.secondaryBtn}>
                    <Text style={styles.secondaryBtnText}>
                      {srv.enabled ? 'Disable' : 'Enable'}
                    </Text>
                  </Pressable>
                </View>
              </GlassCard>
            ))}
          </View>
        )}

        {subTab === 'mouse' && (
          <VirtualMousePad
            onTrackpadTouchChange={touching => setScrollEnabled(!touching)}
          />
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  subBar: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
    paddingVertical: 8,
  },
  subBarContent: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 6,
  },
  subPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  subPillMobile: {
    flex: 0,
    minWidth: 70,
    flexDirection: 'column',
    gap: 3,
    paddingHorizontal: 2,
    paddingVertical: 6,
  },
  subPillTextMobile: {
    fontSize: 10.5,
  },
  subPillActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  subPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  body: {
    padding: 16,
    paddingBottom: 32,
    width: '100%',
    maxWidth: 1180,
    alignSelf: 'center',
  },
  sectionGap: {
    gap: 14,
  },
  card: {
    padding: 15,
    gap: 11,
  },
  muted: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  actionChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  filterChipActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  filterChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  terminalCard: {
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    borderRadius: Radii.sm,
    padding: 10,
    gap: 6,
  },
  terminalTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.teal,
  },
  buildCard: {
    padding: 10,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    gap: 8,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 38,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    color: Colors.textPrimary,
    fontSize: 12.5,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: Radii.sm,
    backgroundColor: Colors.teal,
  },
  primaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.bgBase,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    height: 34,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  secondaryBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.teal,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  itemRowActive: {
    borderColor: Colors.borderActive,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  itemSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  iconBtn: {
    padding: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  monoSmall: {
    fontSize: 11,
    color: Colors.textSecondary,
    fontFamily: Typography.monoFamily,
    lineHeight: 16,
  },
  checkbox: {
    width: 19,
    height: 19,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
