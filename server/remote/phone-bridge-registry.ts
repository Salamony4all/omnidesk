export interface PhoneBridgeConfig {
  url: string;
  token: string;
  port: number;
  label?: string;
  updatedAt: string;
}

let current: PhoneBridgeConfig | null = null;

export function setPhoneBridge(config: Omit<PhoneBridgeConfig, 'updatedAt'>): void {
  current = { ...config, updatedAt: new Date().toISOString() };
}

export function getPhoneBridge(): PhoneBridgeConfig | null {
  return current;
}

export function clearPhoneBridge(): void {
  current = null;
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