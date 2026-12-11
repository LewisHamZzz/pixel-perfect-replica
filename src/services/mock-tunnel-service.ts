import { DEFAULT_SETTINGS, IDLE_CONNECTION, seedLogs, seedProfiles } from "./mock-data";
import type {
  ConnectionSnapshot,
  LogEntry,
  LogLevel,
  Profile,
  ServiceEvent,
  Settings,
  TestReport,
  TestStage,
  TunnelService,
} from "./types";
import { parseVlessUrl, redactSensitive } from "./vless";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const between = (min: number, max: number) => Math.round(min + Math.random() * (max - min));

/** Hosts under .invalid fail their TLS stage so error states can be demonstrated. */
const isBrokenHost = (profile: Profile) => profile.address.endsWith(".invalid");

const STAGES: Array<Pick<TestStage, "id" | "label">> = [
  { id: "dns", label: "DNS lookup" },
  { id: "tcp", label: "TCP connection" },
  { id: "tls", label: "TLS handshake" },
  { id: "proxy", label: "Proxy request" },
  { id: "download", label: "Download test" },
];

/**
 * In-memory stand-in for the future Windows service. Nothing here opens a tunnel,
 * touches the network or persists beyond the page: it only simulates timing and state.
 */
export function createMockTunnelService(): TunnelService {
  let profiles = seedProfiles();
  let settings: Settings = { ...DEFAULT_SETTINGS };
  const logs: LogEntry[] = seedLogs();
  let connection: ConnectionSnapshot = { ...IDLE_CONNECTION };
  let nextLogId = logs.length + 1;
  let nextProfileId = 1;
  let operation = 0;
  let ticker: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(event: ServiceEvent) => void>();

  const emit = (event: ServiceEvent) => listeners.forEach((listener) => listener(event));

  const log = (level: LogLevel, component: string, message: string) => {
    const entry: LogEntry = {
      id: nextLogId++,
      timestamp: Date.now(),
      level,
      component,
      message: redactSensitive(message),
    };
    logs.push(entry);
    emit({ type: "log", entry });
  };

  const setConnection = (next: ConnectionSnapshot) => {
    connection = next;
    emit({ type: "connection", snapshot: { ...connection } });
  };

  const emitProfiles = () => emit({ type: "profiles", profiles: profiles.map((p) => ({ ...p })) });

  const stopTicker = () => {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  };

  const startTicker = () => {
    stopTicker();
    ticker = setInterval(() => {
      const downloadMbps = Math.max(0.4, 12.4 + (Math.random() - 0.5) * 6);
      const uploadMbps = Math.max(0.1, 1.8 + (Math.random() - 0.5) * 1.2);
      const base = connection.latencyMs ?? 50;
      setConnection({
        ...connection,
        downloadMbps,
        uploadMbps,
        sessionSeconds: connection.sessionSeconds + 1,
        bytesDown: connection.bytesDown + (downloadMbps * 1_000_000) / 8,
        bytesUp: connection.bytesUp + (uploadMbps * 1_000_000) / 8,
        latencyMs: Math.max(8, Math.round(base + (Math.random() - 0.5) * 6)),
      });
    }, 1000);
  };

  const findProfile = (profileId: string) => {
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) throw new Error("Profile not found");
    return profile;
  };

  const establish = async (profile: Profile, mode: "connecting" | "reconnecting") => {
    const token = ++operation;
    stopTicker();
    setConnection({ ...IDLE_CONNECTION, status: mode, activeProfileId: profile.id });
    log("info", "tunnel", `${mode === "connecting" ? "Connecting" : "Reconnecting"} to ${profile.name} (${profile.address}:${profile.port})`);
    await delay(500);
    if (token !== operation) return { ...connection };
    log("debug", "dns", `Resolved ${profile.address}`);
    await delay(600);
    if (token !== operation) return { ...connection };
    if (isBrokenHost(profile)) {
      const error = "TLS handshake failed: the server certificate has expired.";
      log("error", "tls", `Handshake with ${profile.address} failed: certificate has expired`);
      setConnection({ ...IDLE_CONNECTION, status: "error", activeProfileId: profile.id, error });
      return { ...connection };
    }
    log("debug", "tls", `Handshake complete, security=${profile.security}, transport=${profile.transport}`);
    await delay(500);
    if (token !== operation) return { ...connection };
    const latencyMs = profile.lastLatencyMs ?? between(35, 180);
    profiles = profiles.map((p) => (p.id === profile.id ? { ...p, lastUsedAt: Date.now(), lastLatencyMs: latencyMs } : p));
    emitProfiles();
    setConnection({ ...IDLE_CONNECTION, status: "connected", activeProfileId: profile.id, latencyMs });
    log("info", "tunnel", `Connected to ${profile.name} in ${settings.vpnMode === "tun" ? "TUN" : "system proxy"} mode (simulated)`);
    startTicker();
    return { ...connection };
  };

  return {
    async getStatus() {
      return { ...connection };
    },

    async connect(profileId) {
      return establish(findProfile(profileId), "connecting");
    },

    async disconnect() {
      operation++;
      stopTicker();
      if (connection.status !== "disconnected") log("info", "tunnel", "Disconnected by user");
      setConnection({ ...IDLE_CONNECTION });
      return { ...connection };
    },

    async reconnect() {
      if (!connection.activeProfileId) throw new Error("No profile to reconnect to");
      return establish(findProfile(connection.activeProfileId), "reconnecting");
    },

    async importProfile(vlessUrl) {
      const draft = parseVlessUrl(vlessUrl);
      await delay(350);
      const profile: Profile = {
        ...draft,
        id: `p-imported-${nextProfileId++}`,
        lastLatencyMs: null,
        lastUsedAt: null,
        isDefault: profiles.length === 0,
      };
      profiles = [...profiles, profile];
      emitProfiles();
      log("info", "config", `Imported profile "${profile.name}" from clipboard (${profile.address}:${profile.port})`);
      return { ...profile };
    },

    async testConnection(profileId, onProgress) {
      const profile = findProfile(profileId);
      const stages: TestStage[] = STAGES.map((s) => ({ ...s, status: "waiting", durationMs: null, detail: "" }));
      const publish = () => onProgress?.(stages.map((s) => ({ ...s })));
      const broken = isBrokenHost(profile);
      const base = profile.lastLatencyMs ?? between(40, 160);
      log("info", "diagnostics", `Connection test started for ${profile.name}`);
      publish();

      let failed = false;
      for (const stage of stages) {
        if (failed) {
          stage.status = "skipped";
          stage.detail = "Skipped because an earlier stage failed";
          continue;
        }
        stage.status = "running";
        publish();
        const wait = stage.id === "download" ? between(1200, 1900) : between(450, 950);
        await delay(wait);
        const durations: Record<TestStage["id"], number> = {
          dns: between(8, 30),
          tcp: base + between(-4, 6),
          tls: base * 2 + between(5, 25),
          proxy: base * 2 + between(20, 60),
          download: wait,
        };
        stage.durationMs = Math.max(1, durations[stage.id]);
        if (broken && stage.id === "tls") {
          stage.status = "failed";
          stage.detail = "Certificate has expired";
          failed = true;
        } else {
          stage.status = "passed";
          const details: Record<TestStage["id"], string> = {
            dns: `Resolved ${profile.address}`,
            tcp: `Port ${profile.port} is open`,
            tls: profile.security === "none" ? "No TLS configured for this profile" : `Negotiated TLS 1.3 (${profile.security})`,
            proxy: "VLESS request accepted",
            download: `${(8 + Math.random() * 10).toFixed(1)} Mbps over 2 MB sample`,
          };
          stage.detail = details[stage.id];
        }
        publish();
      }
      publish();

      const passed = (id: TestStage["id"]) => stages.find((s) => s.id === id)?.status === "passed";
      const averageLatencyMs = passed("tcp") ? Math.max(1, base + between(-3, 3)) : null;
      const allPassed = stages.every((s) => s.status === "passed");
      const summary = {
        serverReachable: passed("tcp"),
        tlsWorking: passed("tls"),
        proxyWorking: passed("proxy"),
        averageLatencyMs,
        recommendation: !allPassed ? "unusable" : (averageLatencyMs ?? 0) > 180 ? "usable" : "good",
      } as const;

      if (averageLatencyMs !== null) {
        profiles = profiles.map((p) => (p.id === profileId ? { ...p, lastLatencyMs: averageLatencyMs } : p));
        emitProfiles();
      }
      log(allPassed ? "info" : "error", "diagnostics", `Connection test for ${profile.name} ${allPassed ? "passed" : "failed"}`);
      return { profileId, stages: stages.map((s) => ({ ...s })), summary } satisfies TestReport;
    },

    async measureLatency(profileId) {
      const profile = findProfile(profileId);
      await delay(between(500, 1100));
      if (isBrokenHost(profile)) {
        log("warn", "tunnel", `Latency probe for ${profile.name} failed: TLS error`);
        return null;
      }
      const latency = Math.max(8, (profile.lastLatencyMs ?? between(40, 200)) + between(-6, 8));
      profiles = profiles.map((p) => (p.id === profileId ? { ...p, lastLatencyMs: latency } : p));
      emitProfiles();
      log("info", "tunnel", `Latency probe finished for ${profile.name}: ${latency} ms`);
      return latency;
    },

    async getProfiles() {
      await delay(250);
      return profiles.map((p) => ({ ...p }));
    },

    async saveProfile(input) {
      await delay(200);
      let saved: Profile;
      if (input.id) {
        saved = { ...(input as Profile) };
        profiles = profiles.map((p) => (p.id === saved.id ? saved : p));
        log("info", "config", `Profile "${saved.name}" updated`);
      } else {
        saved = {
          ...input,
          id: `p-manual-${nextProfileId++}`,
          lastLatencyMs: null,
          lastUsedAt: null,
          isDefault: profiles.length === 0,
        };
        profiles = [...profiles, saved];
        log("info", "config", `Profile "${saved.name}" added`);
      }
      emitProfiles();
      return { ...saved };
    },

    async setDefaultProfile(profileId) {
      findProfile(profileId);
      profiles = profiles.map((p) => ({ ...p, isDefault: p.id === profileId }));
      emitProfiles();
      log("info", "config", `Default profile set to "${findProfile(profileId).name}"`);
      return profiles.map((p) => ({ ...p }));
    },

    async deleteProfile(profileId) {
      const profile = findProfile(profileId);
      await delay(200);
      if (connection.activeProfileId === profileId) {
        operation++;
        stopTicker();
        setConnection({ ...IDLE_CONNECTION });
      }
      profiles = profiles.filter((p) => p.id !== profileId);
      const first = profiles[0];
      if (profile.isDefault && first) profiles = profiles.map((p) => ({ ...p, isDefault: p.id === first.id }));
      emitProfiles();
      log("warn", "config", `Profile "${profile.name}" deleted`);
    },

    async getSettings() {
      return { ...settings, customRoutingRules: [...settings.customRoutingRules] };
    },

    async saveSettings(next) {
      settings = { ...next, customRoutingRules: [...next.customRoutingRules] };
      // Auto-connect only works when the app starts with Windows.
      if (!settings.startWithWindows) settings.autoConnect = false;
      return { ...settings };
    },

    async getLogs() {
      return logs.map((entry) => ({ ...entry }));
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
