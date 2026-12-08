export const INDEX_KEY = "history/index";
export const itemKey = (id) => `audits/${id}`;
export const MAX_ITEMS = 40;
// Anna's legacy storage backend caps a whole app bucket at 256 KiB. Stay well inside it.
export const BUDGET_BYTES = 180_000;

const FULL = new Set(["value_too_large", "state_too_large", "quota_exceeded"]);
const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
const validItem = (item) => item && typeof item.id === "string" && typeof item.digest === "string"
  && typeof item.tool === "string" && typeof item.headline === "string" && Number.isFinite(item.at) && Number.isFinite(item.bytes);

/**
 * Saved audits in the app's own storage bucket: one small index plus one key per receipt,
 * so opening the history tab never downloads every receipt.
 */
export function createHistory(host, now = () => Date.now()) {
  let queue = Promise.resolve();
  // Storage has no transactions; running one operation at a time keeps the index consistent.
  const serial = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  };

  async function readIndex() {
    const stored = await host.load(INDEX_KEY);
    return stored?.v === 1 && Array.isArray(stored.items) ? stored.items.filter(validItem) : [];
  }
  const writeIndex = (items) => host.save(INDEX_KEY, { v: 1, items });

  async function evict(items, count) {
    const dropped = items.splice(Math.max(0, items.length - count), count);
    await Promise.allSettled(dropped.map((item) => host.remove(itemKey(item.id))));
  }

  return {
    list: () => serial(readIndex),

    /** Resolves to `{ saved: true, id }` or `{ saved: false, reason }`. It never throws: a failed save must not hide a finished audit. */
    add: (record) => serial(async () => {
      try {
        const digest = record.receipt.receipt_sha256;
        const items = await readIndex();
        const existing = items.find((item) => item.digest === digest);
        if (existing) return { saved: true, id: existing.id, duplicate: true };

        const at = now();
        const id = `${at.toString(36)}-${digest.slice(0, 12)}`;
        const stored = { v: 1, id, at, tool: record.tool, headline: record.headline, receipt: record.receipt, parsed: record.parsed ?? null };
        const bytes = size(stored);
        if (bytes > BUDGET_BYTES) return { saved: false, reason: "This audit is too large to keep in history. Export it instead." };

        const total = () => items.reduce((sum, item) => sum + item.bytes, 0);
        while (items.length && (items.length >= MAX_ITEMS || total() + bytes > BUDGET_BYTES)) await evict(items, 1);
        const entry = { id, at, tool: record.tool, headline: record.headline.slice(0, 200), digest, bytes };
        try {
          await host.save(itemKey(id), stored);
        } catch (failure) {
          if (!FULL.has(failure?.code) || !items.length) throw failure;
          await evict(items, Math.ceil(items.length / 2));
          await host.save(itemKey(id), stored);
        }
        items.unshift(entry);
        await writeIndex(items);
        return { saved: true, id };
      } catch (failure) {
        return {
          saved: false,
          reason: FULL.has(failure?.code) ? "Anna storage for this app is full. Delete older audits to save new ones."
            : failure?.code === "not_connected" ? "History is only kept when CitePulse runs inside Anna."
              : "Anna storage did not accept this audit. It is still on screen and can be exported.",
        };
      }
    }),

    /** Resolves to the stored audit, or null when it has gone missing (the stale index row is then dropped). */
    open: (id) => serial(async () => {
      const stored = await host.load(itemKey(id));
      if (stored?.v === 1 && stored.receipt && typeof stored.receipt.receipt_sha256 === "string") return stored;
      const items = await readIndex();
      if (items.some((item) => item.id === id)) await writeIndex(items.filter((item) => item.id !== id));
      return null;
    }),

    remove: (id) => serial(async () => {
      const items = await readIndex();
      await writeIndex(items.filter((item) => item.id !== id));
      await host.remove(itemKey(id));
    }),

    clear: () => serial(async () => {
      const items = await readIndex();
      await writeIndex([]);
      await Promise.allSettled(items.map((item) => host.remove(itemKey(item.id))));
    }),
  };
}
