interface Entry {
    status: 'in-progress' | 'done' | 'failed' | 'permanent';
    attempts: number;
    retryAt: number;
    expiresAt: number;
}

/** Bounded duplicate and retry protection. Evicts, never refuses new work. */
export class ActionCache {
    private readonly entries = new Map<string, Entry>();
    constructor(private readonly capacity = 1_000) {}

    begin(key: string, now = Date.now()): boolean {
        let previous = this.entries.get(key);
        if (previous && previous.expiresAt <= now) previous = undefined;
        if (
            previous &&
            (previous.status !== 'failed' ||
                previous.attempts >= 3 ||
                previous.retryAt > now)
        ) {
            return false;
        }
        this.entries.delete(key);
        if (this.entries.size >= this.capacity) this.evict();
        this.entries.set(key, {
            status: 'in-progress',
            attempts: (previous?.attempts ?? 0) + 1,
            retryAt: 0,
            expiresAt: now + 300_000,
        });
        return true;
    }

    finish(
        key: string,
        outcome: 'done' | 'failed' | 'permanent',
        now = Date.now(),
    ): void {
        const entry = this.entries.get(key);
        if (!entry) return;
        entry.status = outcome;
        entry.retryAt = now + 1_500;
        entry.expiresAt = now + (outcome === 'permanent' ? 600_000 : 60_000);
    }

    release(key: string): void {
        this.entries.delete(key);
    }

    private evict(): void {
        let victim: string | undefined;
        for (const [key, entry] of this.entries) {
            victim ??= key;
            if (entry.status !== 'in-progress') {
                victim = key;
                break;
            }
        }
        if (victim !== undefined) this.entries.delete(victim);
    }
}
