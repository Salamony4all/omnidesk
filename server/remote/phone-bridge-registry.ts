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