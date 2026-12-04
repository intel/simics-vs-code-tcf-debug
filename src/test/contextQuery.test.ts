import { test } from "node:test";
import assert from "node:assert/strict";
import {
    type ContextQueryData,
    type ContextQueryResult,
    checkContextQuery,
    contextQueryCompletionPoint,
    contextQueryCompletions,
    contextQueryMatches,
    contextQueryResultIsEmpty,
    describeContextQueryResult,
    formatContextQueryProblem,
    partContextsQuery,
} from "@/contextQuery";

/** The problems of `query`, with the wrong part as text instead of offsets. */
function problems(query: string): { part: string; message: string }[] {
    return checkContextQuery(query).map((p) => ({ part: query.slice(p.start, p.end), message: p.message }));
}

function assertProblem(query: string, part: string, message: RegExp): void {
    const found = problems(query);
    assert.equal(found.length, 1, `${query}: ${JSON.stringify(found)}`);
    assert.equal(found[0].part, part, query);
    assert.match(found[0].message, message, query);
}

// The examples of the Context Query service page, and what the agents accept beyond them.
test("checkContextQuery accepts valid queries", () => {
    for (const query of [
        "",
        "httpd",
        "pid=4711",
        "/server/**",
        '"Linux 2.6.14"/Kernel/*',
        "pid=4711/*",
        "/server/**/HasState=true",
        "  **/HasState=true  ",
        'ID="riscs"/HasState=1',
        "HasState=false,Name=cpu0",
        "0abc",
        'Name="a\\"b\\\\"',
        'IDList="[riscs.third.hart[0], riscs.third.hart[1]]"',
        'HasState=true,IDList="[ a , b ]"',
        'IDList="[]"',
    ]) {
        assert.deepEqual(problems(query), [], query);
    }
});

// Queries built from each rule of the grammar on the Context Query service page.
const GRAMMAR_GOOD = [
    "*",
    "**",
    "/*",
    "/**",
    "**/**",
    "Linux/Kernel/*/HasState=true",
    '**/"Linux 2.6.14"/**',
    "Name=httpd,pid=4711",
    '"httpd"',
    '"pid"=4711',
    'Name="Linux 2.6.14"',
    'Name=""',
    '""',
    "_a_1=_b_2",
    "pid=0",
    'Name="a\\\\b"',
    "ID=cpu0",
    "ID=0",
    'ID="qsp_v2.css.core_cluster.pkg0.core[0][0]"',
    'ID="riscs"/HasState=true',
    'ID="board.cpu[0]",HasState=true',
    '**/ID="nt0.ctx7"',
];

/** Queries that break a rule of the grammar, and the part marked as wrong. */
const GRAMMAR_BAD: [query: string, part: string][] = [
    ["//server", "/"],
    ["server/", "/"],
    ["server//Kernel", "/"],
    ["server/,pid=1", ","],
    ["pid=4711,", ","],
    [",pid=4711", ","],
    ["pid=", "="],
    ["pid==4711", "="],
    ["=4711", "="],
    ["pid=4711=1", "=1"],
    ["***", "***"],
    ["*a", "*a"],
    ["a*", "a*"],
    ["*/", "/"],
    ["**,pid=1", "**"],
    ["pid=*", "*"],
    ["Linux 2.6.14", "Linux 2.6.14"],
    ['"Linux 2.6.14', '"Linux 2.6.14'],
    ['"a\\nb"', "\\n"],
    ["pid=47a1", "47a1"],
    ["pid=-1", "-1"],
    ["Name='httpd'", "'httpd'"],
    ['"a""b"', '"a""b"'],
    ["/server/** /HasState=true", "** "],
    ["ID=nt0.ctx7", "nt0.ctx7"],
    ["ID=board.cpu[0]/HasState=true", "board.cpu[0]"],
    ["ID=", "="],
    ["ID=cpu0=cpu1", "=cpu1"],
    ["ID=cpu*", "cpu*"],
];

test("checkContextQuery follows the grammar of the Context Query service", () => {
    for (const query of GRAMMAR_GOOD) {
        assert.deepEqual(problems(query), [], query);
    }
    for (const [query, part] of GRAMMAR_BAD) {
        assert.deepEqual(
            problems(query).map((p) => p.part),
            [part],
            query,
        );
    }
});

test("checkContextQuery marks unquoted punctuation", () => {
    assertProblem("ID=riscs.third.hart[0]", "riscs.third.hart[0]", /double quotes/);
    assertProblem("/zynqmp.soc/HasState=true", "zynqmp.soc", /double quotes/);
    assertProblem("Name=cpu*", "cpu*", /no wildcards/);
    assertProblem("ID=0x10", "0x10", /number/);
});

test("checkContextQuery marks missing parts", () => {
    assertProblem("a/", "/", /after '\/'/);
    assertProblem("/", "/", /after '\/'/);
    assertProblem("ID=", "=", /a value after '='/);
    assertProblem("a,", ",", /a property after ','/);
    assertProblem("a//b", "/", /not '\/'/);
    assertProblem("=a", "=", /not '='/);
});

test("checkContextQuery marks wrong wildcards, quotes and values", () => {
    assertProblem("**x/a", "**x", /only wildcards/);
    assertProblem("*,HasState=true", "*", /only wildcards/);
    assertProblem('Name="abc', '"abc', /closing/);
    assertProblem('Name="a\\x"', "\\x", /escaped/);
    assertProblem('"a"b', "b", /Expected ',' or '\/'/);
    assertProblem("a=b=c", "=c", /only one value/);
    assertProblem("a=1=c", "=c", /only one value/);
});

test("checkContextQuery tells how to write quotes inside quoted text", () => {
    assertProblem('Name="x"y\\"",ID="z"', '"x"y\\""', /"x\\"y\\""$/);
});

// The Simics agent has no escapes in an IDList, so quoted IDs would be taken with their quotes.
test("checkContextQuery tells to write the IDs of an IDList without quotes", () => {
    assertProblem('IDList="["apa"]"', '"["apa"]"', /without quotes: "\[apa\]"$/);
    assertProblem('IDList="["a", "b"]",HasState=true', '"["a", "b"]"', /without quotes: "\[a, b\]"$/);
    assertProblem('IDList="[\\"a\\", b]"', '"a\\"', /without quotes$/);
});

// The agent takes any HasState value but "true" and "1" as false.
test("checkContextQuery marks HasState values that are not true or false", () => {
    assertProblem("/riscs/HasState=True", "True", /as false/);
    assertProblem("hasstate=yes", "yes", /as false/);
    assert.deepEqual(
        problems("HasState=True/a.b").map((p) => p.part),
        ["True", "a.b"],
    );
});

test("checkContextQuery checks the Simics IDList", () => {
    assertProblem("IDList=abc", "abc", /list of context IDs/);
    assertProblem('IDList="a, b"', '"a, b"', /list of context IDs/);
    assertProblem('IDList="[a,,b]"', ",", /before ','/);
    assertProblem('IDList="[a,]"', ",", /after ','/);
    assertProblem('IDList="[a, b c]"', "b c", /spaces/);
    assertProblem('IDList="[ ]"', "]", /Missing context ID/);
});

test("formatContextQueryProblem names the column and the part", () => {
    const query = " ID=a.b";
    const [problem] = checkContextQuery(query);
    assert.match(formatContextQueryProblem(query, problem), /^Column 5, 'a\.b': Unquoted/);
});

/** Marks the cursor in the queries of the completion tests. */
const CURSOR = "|";

/** What the Simics agent replies to getAttrNames, with duplicates and the default comparator "*". */
const AGENT_ATTRIBUTES = ["IDList", "*", "Name", "ParentID", "HasState", "Name", "ID"];

const QUERY_DATA: ContextQueryData = {
    attributes: AGENT_ATTRIBUTES,
    contexts: [
        { id: "board", name: "board" },
        { id: "board.cpu[0]", name: "cpu[0]", hasState: true },
        { id: "board.cpu[1]", name: "cpu[1]", hasState: true },
        { id: "other.cpu[0]", name: "cpu[0]", hasState: true },
    ],
};

/** The queries that each completion at CURSOR in `query` gives. */
function completed(query: string, data = QUERY_DATA): string[] {
    const cursor = query.indexOf(CURSOR);
    const text = query.replace(CURSOR, "");
    const point = contextQueryCompletionPoint(text, cursor);
    if (!point) {
        return [];
    }
    return contextQueryCompletions(point, data).map((c) => text.slice(0, point.start) + c.text + text.slice(point.end));
}

test("contextQueryCompletions offers wildcards, attributes and names at the start of a part", () => {
    assert.deepEqual(completed(CURSOR), [
        "*",
        "**",
        "IDList=",
        "Name=",
        "ParentID=",
        "HasState=",
        "ID=",
        "board",
        '"cpu[0]"',
        '"cpu[1]"',
    ]);
    assert.deepEqual(completed(`**/${CURSOR}`).slice(0, 2), ["**/*", "**/**"]);
});

test("contextQueryCompletions puts matches at the start before matches inside", () => {
    assert.deepEqual(completed(`id${CURSOR}`), ["IDList=", "ID=", "ParentID="]);
    assert.deepEqual(completed(`1${CURSOR}`), ['"cpu[1]"']);
    assert.deepEqual(completed(`"cpu[${CURSOR}`), ['"cpu[0]"', '"cpu[1]"']);
});

test("contextQueryCompletions offers only attributes after a ','", () => {
    assert.deepEqual(completed(`HasState=true,Na${CURSOR}`), ["HasState=true,Name="]);
});

test("contextQueryCompletions offers the values of an attribute", () => {
    assert.deepEqual(completed(`**/HasState=${CURSOR}`), ["**/HasState=true", "**/HasState=false"]);
    assert.deepEqual(completed(`HasState=t${CURSOR}rue/*`), ["HasState=true/*"]);
    assert.deepEqual(completed(`HasState=true${CURSOR}`), []);
    assert.deepEqual(completed(`ID="board.c${CURSOR}`), ['ID="board.cpu[0]"', 'ID="board.cpu[1]"']);
    assert.deepEqual(completed(`ID=oth${CURSOR}`), ['ID="other.cpu[0]"']);
    assert.deepEqual(completed(`Name=${CURSOR}`), ["Name=board", 'Name="cpu[0]"', 'Name="cpu[1]"']);
    assert.deepEqual(completed(`Unknown=${CURSOR}`), []);
});

test("contextQueryCompletions offers the IDs of the contexts with state in a Simics IDList", () => {
    assert.deepEqual(completed(`IDList=${CURSOR}`), [
        'IDList="[',
        'IDList="[board.cpu[0]]"',
        'IDList="[board.cpu[1]]"',
        'IDList="[other.cpu[0]]"',
    ]);
    assert.deepEqual(completed(`IDList=oth${CURSOR}`), ['IDList="[other.cpu[0]]"']);
    assert.deepEqual(completed(`IDList=${CURSOR},HasState=true`)[1], 'IDList="[board.cpu[0]]",HasState=true');
    assert.deepEqual(completed(`IDList="[board.cpu[0], oth${CURSOR}`), ['IDList="[board.cpu[0], other.cpu[0]]"']);
    assert.deepEqual(completed(`IDList="[board.cpu[0], oth${CURSOR}"`), ['IDList="[board.cpu[0], other.cpu[0]]"']);
    assert.deepEqual(completed(`IDList="[oth${CURSOR}]`), ['IDList="[other.cpu[0]]']);
    assert.deepEqual(completed(`IDList="[oth${CURSOR}, board.cpu[0]]"`), ['IDList="[other.cpu[0], board.cpu[0]]"']);
    assert.deepEqual(completed(`IDList="[board.cpu[${CURSOR}]"`), [
        'IDList="[board.cpu[0]]"',
        'IDList="[board.cpu[1]]"',
    ]);
    assert.deepEqual(
        completed(`IDList="[b${CURSOR}oard.cpu[0], other.cpu[0]]"`)[0],
        'IDList="[board.cpu[0], other.cpu[0]]"',
    );
    assert.deepEqual(completed(`IDList="[board.cpu[0]]"${CURSOR}`), []);
});

test("contextQueryCompletions adds the '[' of an IDList typed without it", () => {
    assert.deepEqual(completed(`IDList="oth${CURSOR}`), ['IDList="[other.cpu[0]]"']);
    assert.deepEqual(completed(`IDList="oth${CURSOR}"`), ['IDList="[other.cpu[0]]"']);
    assert.deepEqual(completed(`IDList="${CURSOR}`).length, 3);
    assert.deepEqual(completed(`IDList="a, oth${CURSOR}`), []);
});

test("contextQueryCompletions offers the names of the contexts the part can select", () => {
    const children = { ...QUERY_DATA, partContextIds: ["board.cpu[0]", "board.cpu[1]"] };
    assert.deepEqual(
        contextQueryCompletions(contextQueryCompletionPoint("board/c", 7)!, children).map((c) => [c.label, c.detail]),
        [
            ["cpu[0]", "board.cpu[0]"],
            ["cpu[1]", "board.cpu[1]"],
        ],
    );
    assert.deepEqual(
        contextQueryCompletions(contextQueryCompletionPoint("c", 1)!, QUERY_DATA).map((c) => c.detail),
        ["2 contexts", "board.cpu[1]"],
    );
});

test("contextQueryCompletionPoint gives the query of the parts before the cursor's part", () => {
    const parent = (query: string) => contextQueryCompletionPoint(query, query.length)?.parentQuery;
    assert.equal(parent(""), "");
    assert.equal(parent("  boa"), "");
    assert.equal(parent("/"), "/");
    assert.equal(parent("/board/c"), "/board");
    assert.equal(parent('"a/b"/c'), '"a/b"');
    assert.equal(parent("**/HasState=true,ID="), "**");
    assert.equal(partContextsQuery(""), undefined);
    assert.equal(partContextsQuery("/"), "/*");
    assert.equal(partContextsQuery("/board"), "/board/*");
});

// Like Simics with OS awareness: a core has its own memory map, a thread uses its process's.
const CORE = "board.cpu[0]";
const PROCESS = "nt0.ctx1";
const THREAD = "nt0.ctx7";
const RUN_CONTROL: Record<string, { Name?: string; ProcessID?: string }> = {
    [CORE]: { Name: "cpu[0]", ProcessID: CORE },
    [PROCESS]: { Name: "Kernel", ProcessID: PROCESS },
    [THREAD]: { Name: CORE, ProcessID: PROCESS },
};
const ORDER = [CORE, PROCESS, THREAD];
const matches = (ids: string[]) => contextQueryMatches(ids, (id) => RUN_CONTROL[id], ORDER);

test("contextQueryMatches orders the contexts and tells which have their own memory map", () => {
    const UNKNOWN = "memory";
    assert.deepEqual(matches([THREAD, UNKNOWN, CORE, THREAD]), [
        { id: CORE, name: "cpu[0]", ownMemoryMap: true },
        { id: THREAD, name: CORE, ownMemoryMap: false },
        { id: UNKNOWN },
    ]);
});

test("describeContextQueryResult tells which contexts get a symbol file", () => {
    const describe = (ids: string[], symbolFile = true) =>
        describeContextQueryResult({ matches: matches(ids) }, symbolFile);
    assert.equal(describe([CORE, THREAD], false), "Selects 2 contexts");
    assert.equal(describe([]), "Selects no contexts");
    assert.equal(describe([CORE]), "Selects 1 context; the symbol file is added to it");
    assert.equal(describe([CORE, PROCESS]), "Selects 2 contexts; the symbol file is added to all of them");
    assert.equal(
        describe([CORE, THREAD]),
        "Selects 2 contexts; the symbol file is added to the one with a memory map of its own",
    );
    assert.equal(
        describe([THREAD]),
        "Selects 1 context, but none has a memory map of its own, so the symbol file is added to none",
    );
    assert.equal(describe(["memory"]), "Selects 1 context");
    const error = "Invalid context query syntax";
    assert.equal(describeContextQueryResult({ error, matches: [] }, true), `The agent refuses the query: ${error}`);
});

test("contextQueryResultIsEmpty warns when nothing is selected or gets the symbol file", () => {
    const result = (ids: string[]): ContextQueryResult => ({ matches: matches(ids) });
    assert.equal(contextQueryResultIsEmpty(result([])), true);
    assert.equal(contextQueryResultIsEmpty(result([THREAD])), false);
    assert.equal(contextQueryResultIsEmpty(result([THREAD]), true), true);
    assert.equal(contextQueryResultIsEmpty(result([THREAD, CORE]), true), false);
});
