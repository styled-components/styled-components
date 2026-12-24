const store = new Map<string, string>();

const AsyncStorage = {
  async clear(): Promise<void> {
    store.clear();
  },
  async getItem(key: string): Promise<string | null> {
    return store.get(key) ?? null;
  },
  async removeItem(key: string): Promise<void> {
    store.delete(key);
  },
  async setItem(key: string, value: string): Promise<void> {
    store.set(key, value);
  },
};

export default AsyncStorage;
