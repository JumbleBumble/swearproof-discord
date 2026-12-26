/** A caller-owned piece of text; `ref` is returned untouched. */
export interface Fragment<T> {
    readonly id: string;
    readonly text: string;
    readonly time: number;
    readonly ref: T;
}

const MAX_GROUPS = 500;
const MAX_FRAGMENT = 12;
const MAX_COMBINED = 48;

/** Short consecutive messages per author and channel, held in memory. */
export class SplitTracker<T> {
    private readonly groups = new Map<string, Fragment<T>[]>();

    /** Short text without spaces. */
    static isFragment(text: string): boolean {
        return !!text && !/\s/u.test(text) && [...text].length <= MAX_FRAGMENT;
    }

    /** Record a fragment and return the recent ones in its group. */
    add(
        group: string,
        fragment: Fragment<T>,
        windowMs: number,
        maxMessages: number,
        now?: number,
    ): readonly Fragment<T>[] {
        const previous = this.groups.get(group) ?? [];
        const latest =
            now ?? Math.max(fragment.time, ...previous.map((e) => e.time));
        const entries = [
            ...previous.filter((e) => e.id !== fragment.id),
            fragment,
        ]
            .filter((e) => latest - e.time <= windowMs)
            .sort((a, b) => a.time - b.time)
            .slice(-maxMessages);
        this.groups.delete(group);
        if (entries.length) this.groups.set(group, entries);
        if (this.groups.size > MAX_GROUPS) {
            this.groups.delete(this.groups.keys().next().value!);
        }
        return entries;
    }

    /** Contiguous runs, shortest first. */
    *windows(entries: readonly Fragment<T>[]): Generator<Fragment<T>[]> {
        for (let length = 2; length <= entries.length; length++) {
            for (let start = 0; start + length <= entries.length; start++) {
                const run = entries.slice(start, start + length);
                const size = run.reduce((n, e) => n + [...e.text].length, 0);
                if (size <= MAX_COMBINED) yield run;
            }
        }
    }

    /** Forget one fragment. */
    remove(id: string): void {
        for (const [group, entries] of this.groups) {
            const kept = entries.filter((e) => e.id !== id);
            if (kept.length) this.groups.set(group, kept);
            else this.groups.delete(group);
        }
    }

    /** Forget a whole group. */
    clear(group: string): void {
        this.groups.delete(group);
    }
}
