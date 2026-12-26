/** Strike storage. Implement this to keep strikes across restarts. */
export interface StrikeStore {
    /** Record a strike. `added` is false if this offence already counted. */
    add(
        key: string,
        offenceId: string,
        expiresAt: number,
    ): Promise<{ added: boolean; count: number }>;
    /** Unexpired strikes. */
    count(key: string): Promise<number>;
    clear(key: string): Promise<void>;
}

/** In-memory strikes: per process and lost on restart. */
export class MemoryStrikeStore implements StrikeStore {
    private readonly users = new Map<string, Map<string, number>>();
    constructor(private readonly capacity = 10_000) {}

    private active(key: string): Map<string, number> {
        const strikes = this.users.get(key) ?? new Map<string, number>();
        const now = Date.now();
        for (const [id, expiresAt] of strikes) {
            if (expiresAt <= now) strikes.delete(id);
        }
        return strikes;
    }

    async add(key: string, offenceId: string, expiresAt: number) {
        const strikes = this.active(key);
        const added = !strikes.has(offenceId);
        if (added) strikes.set(offenceId, expiresAt);
        this.users.delete(key);
        this.users.set(key, strikes);
        if (this.users.size > this.capacity) {
            this.users.delete(this.users.keys().next().value!);
        }
        return { added, count: strikes.size };
    }

    async count(key: string): Promise<number> {
        return this.active(key).size;
    }

    async clear(key: string): Promise<void> {
        this.users.delete(key);
    }
}
