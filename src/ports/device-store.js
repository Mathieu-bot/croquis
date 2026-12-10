// What stays on this device: named texts that survive a reload. Adapter: src/adapters/cache-store.js.

/**
 * @typedef {object} DeviceStore
 * @property {(key: string) => Promise<string | undefined>} get
 * @property {(key: string, value: string) => Promise<void>} put
 * @property {(key: string) => Promise<void>} delete
 * @property {(prefix: string) => Promise<string[]>} keys   The keys starting with `prefix`.
 */
export {};
