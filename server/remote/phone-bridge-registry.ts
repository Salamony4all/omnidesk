export interface PhoneBridgeConfig {
  url: string;
  token: string;
  port: number;
  label?: string;
  updatedAt: string;
}

let current: PhoneBridgeConfig | null = null;
let directBackoffUntil = 0;

export function setPhoneBridge(config: Omit<PhoneBridgeConfig, 'updatedAt'>): void {
  current = { ...config, updatedAt: new Date().toISOString() };
  directBackoffUntil = 0;
}

export function getPhoneBridge(): PhoneBridgeConfig | null {
  return current;
}

export function clearPhoneBridge(): void {
  current = null;
  directBackoffUntil = 0;
}

export function markPhoneBridgeDirectUnreachable(ms = 30_000): void {
  directBackoffUntil = Date.now() + Math.max(0, ms);
}

export function isPhoneBridgeDirectBackedOff(nowMs = Date.now()): boolean {
  return nowMs < directBackoffUntil;
}

export function clearPhoneBridgeDirectBackoff(): void {
  directBackoffUntil = 0;
}

export interface PhoneBridgeRelayResult {
  status: number;
  body: string;
}

export type PhoneBridgeRelay = (
  path: string,
  method: string,
  body?: string,
) => Promise<PhoneBridgeRelayResult>;

let relay: PhoneBridgeRelay | null = null;

export function setPhoneBridgeRelay(next: PhoneBridgeRelay | null): void {
  relay = next;
}

export function getPhoneBridgeRelay(): PhoneBridgeRelay | null {
  return relay;
}