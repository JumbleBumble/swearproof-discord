import type { ReviewQueue } from './review.js';
import {
    REVIEW_VERSION,
    toReviewItem,
    type ReviewItem,
    type ReviewResolution,
    type ReviewStore,
    type ReviewStoreErrorContext,
    type ReviewStoreOperation,
} from './review-store.js';
import type { Verdict } from './types.js';

export type AddedReview =
    | { readonly status: 'created'; readonly id: string }
    | { readonly status: 'duplicate' | 'failed' };

/** Whether an existing record means the same offence needs no new review. */
function blocksRepeat(item: ReviewItem): boolean {
    if (item.expiresAt <= Date.now()) return false;
    if (item.version !== REVIEW_VERSION) return true;
    return item.status !== 'resolved' || item.resolution?.action === 'ignore';
}

/** Calls the store, reports its failures and keeps the queue in step. */
export class ReviewPersistence {
    private loading: Promise<void> | undefined;
    private readonly active = new Set<Promise<unknown>>();
    /** Resolutions that were carried out but could not be written. */
    private readonly unsaved = new Map<string, ReviewItem>();

    constructor(
        private readonly store: ReviewStore,
        private readonly queue: ReviewQueue,
        private readonly report: (
            error: unknown,
            context: ReviewStoreErrorContext,
        ) => void,
    ) {}

    private async call<T>(
        operation: ReviewStoreOperation,
        reviewId: string | undefined,
        task: () => Promise<T>,
    ): Promise<T> {
        try {
            return await task();
        } catch (error) {
            this.report(error, { operation, ...(reviewId && { reviewId }) });
            throw error;
        }
    }

    /** Load pending reviews once. A failed load is retried on the next call. */
    ready(): Promise<void> {
        this.loading ??= this.load().catch((error) => {
            this.loading = undefined;
            throw error;
        });
        return this.loading;
    }

    private async load(): Promise<void> {
        const now = Date.now();
        if (this.store.deleteExpired) {
            await this.call('expire', undefined, () =>
                this.store.deleteExpired!(now),
            ).catch(() => {});
        }
        await this.call('load', undefined, async () => {
            const items = await this.store.loadPending({
                now,
                limit: this.queue.capacity,
            });
            for (const item of items) {
                if (
                    item.version === REVIEW_VERSION &&
                    item.status === 'pending' &&
                    item.expiresAt > now
                ) {
                    this.queue.remember(item);
                }
            }
        });
    }

    /** Let shutdown wait for work that is writing to the store. */
    track<T>(work: Promise<T>): Promise<T> {
        this.active.add(work);
        const done = () => void this.active.delete(work);
        work.then(done, done);
        return work;
    }

    async add(verdict: Verdict): Promise<AddedReview> {
        const item = toReviewItem(verdict);
        const { id } = item;
        const create = () =>
            this.call('create', id, () => this.store.create(item));
        try {
            if (!(await create())) {
                const old = await this.get(id);
                if (old && blocksRepeat(old)) return { status: 'duplicate' };
                await this.call('delete', id, () => this.store.delete(id));
                if (!(await create())) return { status: 'duplicate' };
            }
        } catch {
            return { status: 'failed' };
        }
        this.unsaved.delete(id);
        this.queue.add(verdict, item);
        void this.retryUnsaved();
        return { status: 'created', id };
    }

    get(id: string): Promise<ReviewItem | null> {
        return this.call('get', id, () => this.store.get(id));
    }

    claim(id: string): Promise<boolean> {
        return this.call('claim', id, () => this.store.claim(id, Date.now()));
    }

    /** Record the outcome. False means it is held in memory for a retry. */
    async resolve(
        item: ReviewItem,
        resolution: ReviewResolution,
    ): Promise<boolean> {
        const resolved: ReviewItem = {
            ...item,
            status: 'resolved',
            resolution,
        };
        try {
            await this.call('update', item.id, () =>
                this.store.update(resolved),
            );
        } catch {
            this.unsaved.set(item.id, resolved);
            return false;
        }
        this.unsaved.delete(item.id);
        this.queue.claim(item.id);
        return true;
    }

    /** Remove a review that has expired or never got a card. */
    async discard(id: string): Promise<void> {
        this.queue.claim(id);
        await this.call('delete', id, () => this.store.delete(id)).catch(
            () => {},
        );
    }

    private async retryUnsaved(): Promise<void> {
        for (const item of [...this.unsaved.values()]) {
            if (item.expiresAt <= Date.now()) this.unsaved.delete(item.id);
            else await this.resolve(item, item.resolution!);
        }
    }

    /** Wait for current work, retry unsaved outcomes, return how many remain. */
    async flush(): Promise<number> {
        await this.loading?.catch(() => {});
        while (this.active.size) await Promise.allSettled([...this.active]);
        await this.retryUnsaved();
        return this.unsaved.size;
    }
}
