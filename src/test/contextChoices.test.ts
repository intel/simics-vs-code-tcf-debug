import { test } from "node:test";
import assert from "node:assert/strict";
import {
    addContextTags,
    allCheckedState,
    caseSensitiveNaturalCompare,
    contextChoices,
    describeContextScope,
    fuzzyFilterChoices,
    pickedValues,
    removeContextTag,
    scopeMenuItems,
    selectedBadge,
    toggleAllChecked,
    toggleChecked,
} from "@/contextChoices";

const CONTEXTS = [
    { id: "core-0", name: "board.cpu0" },
    { id: "core-1", name: "board.cpu1" },
];

// The selected call-stack context comes first. Checked entries keep how they
// were written (ID or name), and those the session does not have stay listed.
test("contextChoices checks entries by ID or name and keeps unknown ones", () => {
    const choices = contextChoices(CONTEXTS, ["board.cpu1", "gone"], "core-1");
    assert.deepEqual(choices, [
        {
            label: "board.cpu1",
            description: "Selected call-stack context",
            detail: "core-1",
            value: "board.cpu1",
            picked: true,
        },
        { label: "board.cpu0", description: "core-0", value: "core-0", picked: false },
        { label: "gone", description: "Not found on the agent", value: "gone", picked: true },
    ]);
    assert.deepEqual(pickedValues(choices.filter((c) => c.picked)), ["board.cpu1", "gone"]);
});

// The session's contexts are sorted by name, numbers by value and upper case
// first, after the selected call-stack context. Entries the session does not
// have come last.
test("contextChoices sorts the contexts by name", () => {
    const contexts = [
        { id: "c", name: "board.cpu10" },
        { id: "b", name: "board.cpu2" },
        { id: "z", name: "Alpha" },
        { id: "a", name: "board.cpu2" },
        { id: "s", name: "zeta" },
        { id: "x", name: "Xorg" },
    ];
    assert.deepEqual(
        contextChoices(contexts, ["gone"], "s").map((c) => c.value),
        ["s", "z", "x", "a", "b", "c", "gone"],
    );
    assert.deepEqual(
        fuzzyFilterChoices(contextChoices(contexts, []), "").map(({ choice }) => choice.label),
        ["Alpha", "Xorg", "board.cpu2", "board.cpu2", "board.cpu10", "zeta"],
    );
});

// "ctx" is a run of its own in "ctx4" and part of the run "ctx!", so "ctx4"
// and "ctx103" come before "ctx!".
test("caseSensitiveNaturalCompare compares runs of digits by value and the rest by code unit", () => {
    const sorted = ["ctx103", "B", "ctx4", "a", "ctx", "ctx!", "cpu1.x", "cpu1", "cpu10", "A", "Xorg", "sh", "bash"];
    assert.deepEqual(sorted.sort(caseSensitiveNaturalCompare), [
        "A",
        "B",
        "Xorg",
        "a",
        "bash",
        "cpu1",
        "cpu1.x",
        "cpu10",
        "ctx",
        "ctx4",
        "ctx103",
        "ctx!",
        "sh",
    ]);
    assert.equal(caseSensitiveNaturalCompare("ctx4", "ctx4"), 0);
    assert.ok(caseSensitiveNaturalCompare("cpu99999999999999999998", "cpu99999999999999999999") < 0);
    assert.ok(caseSensitiveNaturalCompare("cpu7", "cpu007") < 0);
});

// An ID wins over a context whose name is the same text.
test("contextChoices matches IDs before names", () => {
    const contexts = [...CONTEXTS, { id: "other", name: "core-0" }];
    assert.deepEqual(
        contextChoices(contexts, ["core-0"]).map((c) => [c.label, c.picked]),
        [
            ["board.cpu0", true],
            ["board.cpu1", false],
            ["core-0", false],
        ],
    );
});

test("describeContextScope", () => {
    assert.equal(describeContextScope({}), "all contexts");
    assert.equal(describeContextScope({ contexts: ["cpu0", "cpu1"] }), "cpu0, cpu1");
    assert.equal(describeContextScope({ contextQuery: "**/HasState=true" }), "contexts matching **/HasState=true");
});

// Typed or pasted text adds one tag per comma-separated entry, after the
// others, and an entry that is already a tag is not added again.
test("addContextTags adds typed text without duplicates", () => {
    assert.deepEqual(addContextTags([], " cpu0 "), ["cpu0"]);
    assert.deepEqual(addContextTags([], " cpu0, ,cpu1,cpu0 "), ["cpu0", "cpu1"]);
    assert.deepEqual(addContextTags(["cpu0"], "cpu1, cpu0,cpu2"), ["cpu0", "cpu1", "cpu2"]);
    assert.deepEqual(addContextTags(["cpu0"], "cpu0"), ["cpu0"]);
    assert.deepEqual(addContextTags(["cpu0"], " , "), ["cpu0"]);
});

// The filter matches the name as a subsequence, never the ID or the status
// text. Equally good matches keep their order.
test("fuzzyFilterChoices matches the label only and keeps the order of equal matches", () => {
    const choices = contextChoices(CONTEXTS, ["gone"]);
    const matches = (filter: string) =>
        fuzzyFilterChoices(choices, filter).map(({ choice, label }) => [choice.label, label]);
    assert.deepEqual(matches("bc0"), [["board.cpu0", [0, 6, 9]]]);
    assert.deepEqual(matches("C1"), [["board.cpu1", [6, 9]]]);
    assert.deepEqual(matches("re-0"), []);
    assert.deepEqual(
        matches("o").map(([name]) => name),
        ["board.cpu0", "board.cpu1", "gone"],
    );
    assert.deepEqual(matches("cpu0core"), []);
    assert.deepEqual(matches("not found"), []);
});

test("fuzzyFilterChoices puts the best matches first", () => {
    const choices = ["anders bertil", "cab", "abba"].map((label) => ({ label }));
    assert.deepEqual(
        fuzzyFilterChoices(choices, "ab").map(({ choice }) => choice.label),
        ["cab", "abba", "anders bertil"],
    );
});

// The checkbox for all rows only looks at the rows shown, so it checks or
// unchecks the filtered rows and keeps the others.
test("allCheckedState and toggleAllChecked work on the rows shown", () => {
    const rows = [{ value: "cpu0" }, { value: "cpu1" }];
    assert.equal(allCheckedState(rows, []), "unchecked");
    assert.equal(allCheckedState(rows, ["cpu1", "other"]), "mixed");
    assert.equal(allCheckedState(rows, ["cpu0", "cpu1"]), "checked");
    assert.equal(allCheckedState([], ["cpu0"]), "unchecked");
    assert.deepEqual(toggleAllChecked(rows, ["other", "cpu1"]), ["other", "cpu1", "cpu0"]);
    assert.deepEqual(toggleAllChecked(rows, ["cpu0", "other", "cpu1"]), ["other"]);
    assert.deepEqual(toggleAllChecked([], ["other"]), ["other"]);
});

test("toggleChecked and selectedBadge", () => {
    assert.deepEqual(toggleChecked(["cpu0"], "cpu1"), ["cpu0", "cpu1"]);
    assert.deepEqual(toggleChecked(["cpu0", "cpu1"], "cpu0"), ["cpu1"]);
    assert.equal(selectedBadge([]), "0 Selected");
    assert.equal(selectedBadge(["cpu0", "cpu1", "cpu0"]), "2 Selected");
});

test("removeContextTag removes the tag at an index", () => {
    assert.deepEqual(removeContextTag(["cpu0", "cpu1", "cpu2"], 1), ["cpu0", "cpu2"]);
    assert.deepEqual(removeContextTag(["cpu0"], 0), []);
    assert.deepEqual(removeContextTag(["cpu0"], 1), ["cpu0"]);
});

// The menu starts on the item for the current scope. Another scope than all
// or the selected context gets an item of its own at the top.
test("scopeMenuItems offers the current scope, all, the selected context, pick and query", () => {
    const menu = (scope: Parameters<typeof scopeMenuItems>[0], selectedId?: string) =>
        scopeMenuItems(scope, CONTEXTS, selectedId).map((item) => [item.label, item.active ?? false]);
    assert.deepEqual(menu({ contexts: [] }, "core-1"), [
        ["$(globe) All contexts", true],
        ["$(debug-stackframe) board.cpu1", false],
        ["$(checklist) Pick Contexts...", false],
        ["$(filter) Context Query...", false],
    ]);
    assert.deepEqual(menu({ contexts: ["core-1"] }, "core-1").slice(0, 2), [
        ["$(globe) All contexts", false],
        ["$(debug-stackframe) board.cpu1", true],
    ]);
    assert.deepEqual(menu({ contexts: ["core-0", "gone"] }).slice(0, 2), [
        ["$(check) board.cpu0, gone", true],
        ["$(globe) All contexts", false],
    ]);
    const [current] = scopeMenuItems({ contextQuery: "HasState=true" }, CONTEXTS);
    assert.equal(current.label, "$(check) Contexts matching HasState=true");
    assert.deepEqual(current.action, { scope: { contextQuery: "HasState=true" } });
});
