import {create} from 'zustand';
import {DetailedTelemetry, HardwareInfo, RouteInfo, RoutingMode, SystemTelemetry} from '../types';

interface SystemState {
  isConnected: boolean;
  cpuPercent: number;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  detailed: DetailedTelemetry | null;
  hardware: HardwareInfo | null;
  activeModel: string;
  hardwareMode: string;
  operatorName: string;
  operatorTitle: string;
  /** Smart LLM routing: auto | offline | online */
  routingMode: RoutingMode;
  internet: boolean;
  localEngine: boolean;
  localModel: string | null;
  lastRoute: RouteInfo | null;
  setRouting: (r: Partial<{routingMode: RoutingMode; internet: boolean; localEngine: boolean; localModel: string | null}>) => void;
  setLastRoute: (route: RouteInfo | null) => void;
  setConnected: (connected: boolean) => void;
  setOperatorProfile: (name: string, title: string) => void;
  updateTelemetry: (telemetry: SystemTelemetry) => void;
  setDetailedTelemetry: (detailed: DetailedTelemetry) => void;
  setHardwareInfo: (info: HardwareInfo, activeModel: string) => void;
}

export const useSystemStore = create<SystemState>(set => ({
  isConnected: false,
  cpuPercent: 0,
  ramPercent: 0,
  ramUsedGb: 0,
  ramTotalGb: 16,
  detailed: null,
  hardware: null,
  activeModel: 'edith:latest',
  hardwareMode: 'auto (cpu)',
  operatorName: 'BOSS',
  operatorTitle: 'Boss',
  routingMode: 'auto',
  internet: true,
  localEngine: true,
  localModel: null,
  lastRoute: null,
  setRouting: r => set(r),
  setLastRoute: lastRoute => set({lastRoute}),
  setConnected: isConnected => set({isConnected}),
  setOperatorProfile: (name, title) =>
    set({operatorName: name.toUpperCase(), operatorTitle: title}),
  updateTelemetry: data =>
    set({
      cpuPercent: data.cpu_percent,
      ramPercent: data.ram_percent,
      ramUsedGb: data.ram_used_gb,
      ramTotalGb: data.ram_total_gb,
    }),
  setDetailedTelemetry: detailed => set({detailed}),
  setHardwareInfo: (hardware, activeModel) =>
    set({
      hardware,
      activeModel,
      hardwareMode: hardware.has_cuda ? `CUDA (${hardware.device_name})` : 'CPU (int8)',
    }),
}));
