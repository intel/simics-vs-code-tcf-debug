/*
 * Fuzzy (subsequence) matching for filter boxes. No vscode or React imports,
 * so that it can be tested and used by the webview.
 */

/** A filter character matched at `index`, and the best way to get there. */
interface Step {
    index: number;
    /** The number of matched characters next to each other that end here. */
    run: number;
    /** The longest run so far. */
    longest: number;
    /** The index of the first matched character. */
    start: number;
    prev?: Step;
}

/** Keeps `step` in `steps` under `key` unless a step there starts later, so its matches are closer together. */
function keepLatestStart<K>(steps: Map<K, Step>, key: K, step: Step): void {
    const kept = steps.get(key);
    if (!kept || step.start > kept.start) {
        steps.set(key, step);
    }
}

/**
 * Returns the indexes of the characters of `text` that match `filter`, or
 * undefined if it does not match. Each character of `filter`, whitespace
 * left out, must appear in `text` in the same order, ignoring case. Of all
 * ways to match, the one with the longest run of characters next to each
 * other is returned, then the one with the shortest distance from the first
 * to the last character, then the first one. An empty filter returns `[]`.
 */
export function fuzzyMatch(text: string, filter: string): number[] | undefined {
    const lowerCase = (s: string) => s.split("").map((c) => c.toLowerCase());
    const wanted = lowerCase(filter.replace(/\s+/g, ""));
    if (wanted.length === 0) {
        return [];
    }
    const lower = lowerCase(text);
    // For each text index, the steps of the previous filter character there.
    let previous: Step[][] = [];
    for (let j = 0; j < wanted.length; j++) {
        const current: Step[][] = [];
        // Steps of the previous character at least two characters before i, by longest run.
        const before = new Map<number, Step>();
        for (let i = 0; i < lower.length; i++) {
            for (const step of previous[i - 2] ?? []) {
                keepLatestStart(before, step.longest, step);
            }
            if (lower[i] !== wanted[j]) {
                continue;
            }
            const steps = new Map<string, Step>();
            const add = (step: Step) => keepLatestStart(steps, `${step.run},${step.longest}`, step);
            if (j === 0) {
                add({ index: i, run: 1, longest: 1, start: i });
            }
            for (const prev of previous[i - 1] ?? []) {
                const run = prev.run + 1;
                add({ index: i, run, longest: Math.max(prev.longest, run), start: prev.start, prev });
            }
            for (const prev of before.values()) {
                add({ index: i, run: 1, longest: prev.longest, start: prev.start, prev });
            }
            current[i] = [...steps.values()];
        }
        previous = current;
    }
    let best: Step | undefined;
    for (const step of previous.flat()) {
        if (!best || compareScores(step.longest, step.index - step.start, best.longest, best.index - best.start) < 0) {
            best = step;
        }
    }
    if (!best) {
        return undefined;
    }
    const indexes: number[] = [];
    for (let step: Step | undefined = best; step; step = step.prev) {
        indexes.unshift(step.index);
    }
    return indexes;
}

/** Orders the longest run first, then the shortest span from the first to the last matched character. */
function compareScores(longestA: number, spanA: number, longestB: number, spanB: number): number {
    return longestB - longestA || spanA - spanB;
}

/** The length of the longest run of indexes next to each other. */
function longestRun(indexes: readonly number[]): number {
    let longest = 0;
    let run = 0;
    indexes.forEach((index, i) => {
        run = i > 0 && index === indexes[i - 1] + 1 ? run + 1 : 1;
        longest = Math.max(longest, run);
    });
    return longest;
}

/**
 * Compares the indexes from two `fuzzyMatch()` calls with the same filter for
 * sorting, the better match first: the one with the longest run of matched
 * characters next to each other, else the one whose matched characters are
 * closest together.
 */
export function compareFuzzyMatches(a: readonly number[], b: readonly number[]): number {
    const span = (indexes: readonly number[]) => (indexes.length > 0 ? indexes[indexes.length - 1] - indexes[0] : 0);
    return compareScores(longestRun(a), span(a), longestRun(b), span(b));
}
