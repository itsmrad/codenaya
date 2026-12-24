/**
 * For tests: the few parts of IndexedDB that draft-images.ts uses, since the test
 * DOM has none. It keeps the order of a browser: deleting a database waits for
 * its open connections, and whoever opens it after that waits for the deletion.
 */
export const createFakeIndexedDb = () => {
  type Saved = { id: string; file: File; savedAt: number };
  const request = <T>() => ({}) as { result: T; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };
  let images: Map<string, Saved> | null = null;
  let connections = 0;
  const jobs: { deletes: boolean; run: () => void }[] = [];
  const pump = (): void =>
    queueMicrotask(() => {
      if (fake.held || !jobs.length || (jobs[0].deletes && connections)) return;
      jobs.shift()!.run();
      pump();
    });
  const fake = {
    /** Set to make every write fail, as a full disk does. */
    full: false,
    /** Set to answer nothing, until `release`. */
    held: false,
    release: () => {
      fake.held = false;
      pump();
    },
    ids: () => [...(images?.keys() ?? [])],
    /** Changes a saved picture behind the app's back. */
    patch: (id: string, change: Partial<Saved>) => void images!.set(id, { ...images!.get(id)!, ...change }),
    seed: (saved: Saved) => void (images ??= new Map()).set(saved.id, saved),

    open: () => {
      const opening = request<unknown>();
      jobs.push({
        deletes: false,
        run: () => {
          connections += 1;
          opening.result = {
            createObjectStore: () => (images = new Map()),
            close: () => {
              connections -= 1;
              pump();
            },
            transaction: () => {
              const before = new Map(images!);
              const transaction = {
                error: null as unknown,
                oncomplete: () => {},
                onabort: () => {},
                objectStore: () => ({
                  put: (saved: Saved) => {
                    if (fake.full) transaction.error = new DOMException("full", "QuotaExceededError");
                    images!.set(saved.id, saved);
                  },
                  delete: (id: string) => images!.delete(id),
                  getAll: () => {
                    const reading = request<Saved[]>();
                    queueMicrotask(() => {
                      reading.result = [...images!.values()];
                      reading.onsuccess?.();
                      if (transaction.error) images = before;
                      queueMicrotask(() => (transaction.error ? transaction.onabort() : transaction.oncomplete()));
                    });
                    return reading;
                  },
                }),
              };
              return transaction;
            },
          };
          if (!images) opening.onupgradeneeded?.();
          opening.onsuccess?.();
        },
      });
      pump();
      return opening;
    },
    deleteDatabase: () => {
      jobs.push({ deletes: true, run: () => (images = null) });
      pump();
      return request();
    },
  };
  return fake;
};
