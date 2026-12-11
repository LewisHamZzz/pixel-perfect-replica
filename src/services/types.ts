export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export type SecurityMode = "tls" | "reality" | "none";

export interface Profile {
  id: string;
  name: string;
  location: string;
  address: string;
  port: number;
  /** Sensitive. Never render or log unmasked. */
  uuid: string;
  encryption: string;
  security: SecurityMode;
  transport: string;
  host: string;
  path: string;
  sni: string;
  fingerprint: string;
  /** Sensitive (REALITY public key). */
  publicKey: string;
  /** Sensitive (REALITY short id). */
  shortId: string;
  flow: string;
  /** URL parameters the client does not understand yet, kept verbatim. */
  extraParams: Record<string, string>;
  lastLatencyMs: number | null;
  lastUsedAt: number | null;
  isDefault: boolean;
}

export type ProfileDraft = Omit<Profile, "id" | "lastLatencyMs" | "lastUsedAt" | "isDefault">;

export interface ConnectionSnapshot {
  status: ConnectionStatus;
  activeProfileId: string | null;
  error: string | null;
  latencyMs: number | null;
  downloadMbps: number;
  uploadMbps: number;
  sessionSeconds: number;
  bytesDown: number;
  bytesUp: number;
}

export type VpnMode = "tun" | "system-proxy";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Settings {
  // General
  startWithWindows: boolean;
  autoConnect: boolean;
  startMinimized: boolean;
  connectOnUntrustedWifi: boolean;
  showNotifications: boolean;
  rememberLastProfile: boolean;
  // Connection
  vpnMode: VpnMode;
  connectionTimeoutSec: number;
  autoReconnect: boolean;
  maxReconnectAttempts: number;
  reconnectDelaySec: number;
  keepAlive: boolean;
  // Routing
  globalMode: boolean;
  bypassPrivateNetworks: boolean;
  bypassLocalNetwork: boolean;
  customRoutingRules: string[];
  // DNS
  useVpnDns: boolean;
  customDnsServer: string;
  preventDnsLeaks: boolean;
  // Privacy
  blockLanWhileConnected: boolean;
  killSwitch: boolean;
  clearClipboardAfterImport: boolean;
  storeProfilesLocallyOnly: boolean;
  anonymousDiagnostics: boolean;
  // Advanced
  logLevel: LogLevel;
  enableMux: boolean;
  trafficSniffing: boolean;
  allowInsecureTls: boolean;
  localSocksPort: number;
}

export interface LogEntry {
  id: number;
  timestamp: number;
  level: LogLevel;
  component: string;
  message: string;
}

export type TestStageId = "dns" | "tcp" | "tls" | "proxy" | "download";
export type TestStageStatus = "waiting" | "running" | "passed" | "failed" | "skipped";

export interface TestStage {
  id: TestStageId;
  label: string;
  status: TestStageStatus;
  durationMs: number | null;
  detail: string;
}

export interface TestSummary {
  serverReachable: boolean;
  tlsWorking: boolean;
  proxyWorking: boolean;
  averageLatencyMs: number | null;
  recommendation: "good" | "usable" | "unusable";
}

export interface TestReport {
  profileId: string;
  stages: TestStage[];
  summary: TestSummary;
}

export type ServiceEvent =
  | { type: "connection"; snapshot: ConnectionSnapshot }
  | { type: "profiles"; profiles: Profile[] }
  | { type: "log"; entry: LogEntry };

/**
 * The only boundary between the UI and the tunnel backend.
 * Today: an in-memory mock. Later: a client for the Windows service's named-pipe API.
 * Every method is async and returns plain data so the swap needs no UI changes.
 */
export interface TunnelService {
  getStatus(): Promise<ConnectionSnapshot>;
  connect(profileId: string): Promise<ConnectionSnapshot>;
  disconnect(): Promise<ConnectionSnapshot>;
  reconnect(): Promise<ConnectionSnapshot>;
  importProfile(vlessUrl: string): Promise<Profile>;
  testConnection(profileId: string, onProgress?: (stages: TestStage[]) => void): Promise<TestReport>;
  measureLatency(profileId: string): Promise<number | null>;
  getProfiles(): Promise<Profile[]>;
  saveProfile(profile: Profile | (ProfileDraft & { id?: undefined })): Promise<Profile>;
  setDefaultProfile(profileId: string): Promise<Profile[]>;
  deleteProfile(profileId: string): Promise<void>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  getLogs(): Promise<LogEntry[]>;
  subscribe(listener: (event: ServiceEvent) => void): () => void;
}
