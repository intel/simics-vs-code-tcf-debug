import { test } from "node:test";
import assert from "node:assert/strict";
import { compareFuzzyMatches, fuzzyMatch } from "@/fuzzyMatch";

// Each filter character must follow the previous one.
test("fuzzyMatch matches a subsequence and returns its indexes", () => {
    assert.deepEqual(fuzzyMatch("board.cpu0", "bc0"), [0, 6, 9]);
    assert.deepEqual(fuzzyMatch("board.cpu0", "o"), [1]);
    assert.equal(fuzzyMatch("board.cpu0", "0b"), undefined);
});

test("fuzzyMatch ignores case", () => {
    assert.deepEqual(fuzzyMatch("Board.CPU0", "bCp"), [0, 6, 7]);
});

test("fuzzyMatch ignores whitespace in the filter", () => {
    assert.deepEqual(fuzzyMatch("board.cpu0", " b  c\t0 "), [0, 6, 9]);
});

test("fuzzyMatch with an empty filter matches without indexes", () => {
    assert.deepEqual(fuzzyMatch("board.cpu0", ""), []);
    assert.deepEqual(fuzzyMatch("board.cpu0", "  "), []);
    assert.deepEqual(fuzzyMatch("", ""), []);
});

test("fuzzyMatch does not match swapped characters", () => {
    assert.equal(fuzzyMatch("cpu0", "cup0"), undefined);
    assert.equal(fuzzyMatch("", "a"), undefined);
});

// Of several ways to match, the longest run of characters next to each other
// wins, then the shortest span, then the first one.
test("fuzzyMatch takes the best way to match", () => {
    assert.deepEqual(fuzzyMatch("a_b_ab", "ab"), [4, 5]);
    assert.deepEqual(fuzzyMatch("abx_a_b_c", "abc"), [0, 1, 8]);
    assert.deepEqual(fuzzyMatch("a__b_a_b", "ab"), [5, 7]);
    assert.deepEqual(fuzzyMatch("a_b_a_b", "ab"), [0, 2]);
    assert.deepEqual(fuzzyMatch("cpu_cpu0", "cpu0"), [4, 5, 6, 7]);
});

test("compareFuzzyMatches puts the longest run first, then the shortest span", () => {
    const sorted = (texts: string[], filter: string) =>
        texts
            .map((text) => ({ text, indexes: fuzzyMatch(text, filter)! }))
            .sort((a, b) => compareFuzzyMatches(a.indexes, b.indexes))
            .map(({ text }) => text);
    assert.deepEqual(sorted(["anders bertil", "abba"], "ab"), ["abba", "anders bertil"]);
    assert.deepEqual(sorted(["a_b_c", "ab___c"], "abc"), ["ab___c", "a_b_c"]);
    assert.deepEqual(sorted(["a___b", "a__b", "x_a___b"], "ab"), ["a__b", "a___b", "x_a___b"]);
    assert.equal(compareFuzzyMatches([], []), 0);
});
