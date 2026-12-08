import React, {useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CheckSquare,
  ExternalLink,
  FolderGit2,
  Hammer,
  MousePointer2,
  Plug,
  Plus,
  Trash2,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {api} from '../api/client';
import {queryKeys} from '../api/queryClient';
import {GlassCard} from '../components/ui/GlassCard';
import {StatusBadge} from '../components/ui/StatusBadge';
import {VirtualMousePad} from '../components/builders/VirtualMousePad';

type BuilderSubTab = 'workspaces' | 'mcp' | 'productivity' | 'mouse';

export const BuilderScreen: React.FC = () => {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<BuilderSubTab>('workspaces');
  const [newWsName, setNewWsName] = useState('');
  const [buildPrompt, setBuildPrompt] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [reminderMsg, setReminderMsg] = useState('');

  const {data: wsData} = useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: () => api.getWorkspaces(),
    enabled: subTab === 'workspaces',
  });

  const {data: buildsData} = useQuery({
    queryKey: queryKeys.builds,
    queryFn: () => api.getAntigravityBuilds(),
    enabled: subTab === 'workspaces',
    refetchInterval: 5000,
  });

  const {data: mcpData} = useQuery({
    queryKey: queryKeys.mcpServers,
    queryFn: () => api.getMCPServers(),
    enabled: subTab === 'mcp',
  });

  const {data: tasks = []} = useQuery({
    queryKey: queryKeys.tasks(),
    queryFn: () => api.getTasks(),
    enabled: subTab === 'productivity',
  });

  const {data: reminders = []} = useQuery({
    queryKey: queryKeys.reminders,
    queryFn: () => api.getReminders(),
    enabled: subTab === 'productivity',
  });

  const selectWs = useMutation({
    mutationFn: (path: string) => api.selectWorkspace(path),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.workspaces}),
  });

  const createWs = useMutation({
    mutationFn: (name: string) => api.createWorkspace(name),
    onSuccess: () => {
      setNewWsName('');
      qc.invalidateQueries({queryKey: queryKeys.workspaces});
    },
  });

  const startBuild = useMutation({
    mutationFn: (prompt: string) =>
      api.startAntigravityBuild(prompt, wsData?.active_workspace?.path),
    onSuccess: () => {
      setBuildPrompt('');
      qc.invalidateQueries({queryKey: queryKeys.builds});
    },
  });

  const toggleMcp = useMutation({
    mutationFn: ({id, enabled}: {id: string; enabled: boolean}) =>
      api.toggleMCPServer(id, enabled),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.mcpServers}),
  });

  const createTask = useMutation({
    mutationFn: (title: string) => api.createTask(title),
    onSuccess: () => {
      setTaskTitle('');
      qc.invalidateQueries({queryKey: queryKeys.tasks()});
      qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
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
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.tasks()}),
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

  const TABS: {key: BuilderSubTab; label: string; icon: any}[] = [
    {key: 'workspaces', label: 'Workspaces & Build', icon: FolderGit2},
    {key: 'mcp', label: 'MCP Hub', icon: Plug},
    {key: 'productivity', label: 'Tasks & Reminders', icon: CheckSquare},
    {key: 'mouse', label: 'Virtual Mouse', icon: MousePointer2},
  ];

  return (
    <View style={styles.root}>
      {/* Sub-navigation bar */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.subBar}
        contentContainerStyle={styles.subBarContent}>
        {TABS.map(t => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setSubTab(t.key)}
              style={[styles.subPill, active && styles.subPillActive]}>
              <Icon
                size={13}
                color={active ? Colors.teal : Colors.textMuted}
              />
              <Text style={[styles.subPillText, active && {color: Colors.teal}]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.body}>
        {subTab === 'workspaces' && (
          <View style={styles.sectionGap}>
            <GlassCard variant="featured" style={styles.card}>
              <Text style={Typography.h2}>Antigravity Project Builder</Text>
              <Text style={styles.muted}>
                Active Workspace: {wsData?.active_workspace?.name || 'None'} (
                {wsData?.active_workspace?.path || 'Default'})
              </Text>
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

              {(buildsData?.builds || []).slice(0, 4).map(b => (
                <View key={b.build_id} style={styles.itemRow}>
                  <View style={{flex: 1}}>
                    <Text numberOfLines={1} style={styles.itemTitle}>
                      {b.prompt}
                    </Text>
                    <Text style={styles.itemSub}>{b.workspace_path}</Text>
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
              ))}
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Workspaces</Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={newWsName}
                  onChangeText={setNewWsName}
                  placeholder="New workspace name..."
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
                  <View style={{flex: 1}}>
                    <Text style={styles.itemTitle}>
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

        {subTab === 'mcp' && (
          <View style={styles.sectionGap}>
            {(mcpData?.servers || []).map(srv => (
              <GlassCard
                key={srv.id}
                variant={srv.status === 'error' ? 'danger' : srv.enabled ? 'featured' : 'default'}
                style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{flex: 1}}>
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

                <View style={styles.rowBetween}>
                  <Text style={styles.monoSmall}>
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

        {subTab === 'productivity' && (
          <View style={styles.sectionGap}>
            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Tasks</Text>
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

              {tasks.map(task => {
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
                      ]}
                    />
                    <View style={{flex: 1}}>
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
                  <View style={{flex: 1}}>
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

        {subTab === 'mouse' && <VirtualMousePad />}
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
    maxHeight: 50,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  subBarContent: {
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 8,
  },
  subPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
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
  },
  sectionGap: {
    gap: 14,
  },
  card: {
    padding: 16,
    gap: 12,
  },
  muted: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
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
    paddingHorizontal: 12,
    height: 36,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  secondaryBtnText: {
    fontSize: 12,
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
  },
  monoSmall: {
    flex: 1,
    fontSize: 11,
    color: Colors.textMuted,
    fontFamily: Typography.monoFamily,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: Colors.textMuted,
  },
});
