import type { ReviewItem, ReviewStore } from '../src/review-store.js';

/** Keeps only JSON, as a database would, so no object survives a "restart". */
export class MemoryReviewStore implements ReviewStore {
    readonly rows = new Map<string, string>();
    /** Operations that should reject. */
    readonly down = new Set<keyof ReviewStore>();
    readonly calls: (keyof ReviewStore)[] = [];

    private use(operation: keyof ReviewStore): void {
        this.calls.push(operation);
        if (this.down.has(operation)) throw new Error(`${operation} down`);
    }

    all(): ReviewItem[] {
        return [...this.rows.values()].map((r) => JSON.parse(r) as ReviewItem);
    }

    put(item: ReviewItem): void {
        this.rows.set(item.id, JSON.stringify(item));
    }

    private read(id: string): ReviewItem | null {
        const row = this.rows.get(id);
        return row ? (JSON.parse(row) as ReviewItem) : null;
    }

    async loadPending({ now, limit }: { now: number; limit: number }) {
        this.use('loadPending');
        return this.all()
            .filter((i) => i.status === 'pending' && i.expiresAt > now)
            .slice(0, limit);
    }

    async create(item: ReviewItem) {
        this.use('create');
        if (this.rows.has(item.id)) return false;
        this.put(item);
        return true;
    }

    async get(id: string) {
        this.use('get');
        return this.read(id);
    }

    async claim(id: string, now: number) {
        this.use('claim');
        const item = this.read(id);
        if (item?.status !== 'pending' || item.expiresAt <= now) return false;
        this.put({ ...item, status: 'resolving' });
        return true;
    }

    async update(item: ReviewItem) {
        this.use('update');
        if (!this.rows.has(item.id)) throw new Error('not found');
        this.put(item);
    }

    async delete(id: string) {
        this.use('delete');
        this.rows.delete(id);
    }
}
