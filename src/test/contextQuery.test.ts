import { test } from "node:test";
import assert from "node:assert/strict";
import {
    type ContextQueryData,
    type ContextQueryResult,
    applyCompletion,
    checkContextQuery,
    contextQueryCompletionPoint,
    contextQueryCompletions,
    contextQueryListing,
    contextQueryMatches,
    contextQueryProblems,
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

// The agent takes any HasState value but "true" and "1" as false.
test("checkContextQuery marks HasState values that are not true or false", () => {
    assertProblem("/riscs/HasState=True", "True", /as false/);
    assertProblem("hasstate=yes", "yes", /as false/);
    assert.deepEqual(
        problems("HasState=True/a.b").map((p) => p.part),
        ["True", "a.b"],
    );
});

test("formatContextQueryProblem names the column and the part", () => {
    const query = " ID=a.b";
    const [problem] = checkContextQuery(query);
    assert.match(formatContextQueryProblem(query, problem), /^Column 5, 'a\.b': Unquoted/);
});

/** Marks the cursor in the queries of the completion tests. */
const CURSOR = "|";

/**
 * What the Simics agent replies to getAttrNames, with duplicates, the default
 * comparator "*" and the attributes that are never offered.
 */
const AGENT_ATTRIBUTES = ["IDList", "*", "Name", "ParentID", "TreeID", "HasState", "Name", "ID"];

const QUERY_DATA: ContextQueryData = {
    attributes: AGENT_ATTRIBUTES,
    contexts: [
        { id: "board", name: "board" },
        { id: "board.cpu[0]", name: "cpu[0]" },
        { id: "board.cpu[1]", name: "cpu[1]" },
        { id: "other.cpu[0]", name: "cpu[0]" },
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
        "HasState=",
        "ID=",
        "Name=",
        "ParentID=",
        "board",
        '"cpu[0]"',
        '"cpu[1]"',
    ]);
    assert.deepEqual(completed(`**/${CURSOR}`).slice(0, 2), ["**/*", "**/**"]);
});

test("contextQueryCompletions puts wildcards first, then attributes, then the others, each sorted by name", () => {
    const data = {
        ...QUERY_DATA,
        attributes: ["name", "Name", "ID"],
        contexts: [
            { id: "b", name: "b" },
            { id: "A", name: "A" },
            { id: "a", name: "a" },
        ],
    };
    assert.deepEqual(completed(CURSOR, data), ["*", "**", "ID=", "Name=", "name=", "A", "a", "b"]);
    assert.deepEqual(completed(`id${CURSOR}`), ["ID=", "ParentID="]);
    assert.deepEqual(completed(`a${CURSOR}`, data), ["a", "Name=", "name=", "A"]);
    assert.deepEqual(completed(`1${CURSOR}`), ['"cpu[1]"']);
    assert.deepEqual(completed(`"cpu[${CURSOR}`), ['"cpu[0]"', '"cpu[1]"']);
});

// Like Simics with OS awareness, where a process "sh" sits next to "psplash".
test("contextQueryCompletions offers a name that is typed in full, first", () => {
    const data = {
        ...QUERY_DATA,
        contexts: [
            { id: "nt0.ctx103", name: "psplash" },
            { id: "nt0.ctx805", name: "sh" },
        ],
    };
    assert.deepEqual(
        contextQueryCompletions(contextQueryCompletionPoint("sh", 2)!, data).map((c) => [c.label, c.detail]),
        [
            ["sh", "nt0.ctx805"],
            ["psplash", "nt0.ctx103"],
        ],
    );
});

// The Simics IDs of OS awareness threads, such as nt0.ctx4 and nt0.ctx103.
test("contextQueryCompletions sorts numbers in IDs and names by value", () => {
    const data = {
        ...QUERY_DATA,
        contexts: [
            { id: "nt0.ctx103", name: "cpu[10]" },
            { id: "nt0.ctx4", name: "cpu[2]" },
            { id: "nt0.ctx12", name: "cpu[1]" },
        ],
    };
    assert.deepEqual(completed(`ID=${CURSOR}`, data), ['ID="nt0.ctx4"', 'ID="nt0.ctx12"', 'ID="nt0.ctx103"']);
    assert.deepEqual(completed(`Name=${CURSOR}`, data), ['Name="cpu[1]"', 'Name="cpu[2]"', 'Name="cpu[10]"']);
});

test("contextQueryCompletions offers only attributes after a ','", () => {
    assert.deepEqual(completed(`HasState=true,Na${CURSOR}`), ["HasState=true,Name="]);
});

// The Simics IDList and TreeID are not documented and may go away.
test("contextQueryCompletions never offers IDList and TreeID", () => {
    assert.deepEqual(completed(`idl${CURSOR}`), []);
    assert.deepEqual(completed(`HasState=true,tree${CURSOR}`), []);
    const otherCase = { ...QUERY_DATA, attributes: ["idlist", "TREEID", "Name"] };
    assert.deepEqual(completed(`HasState=true,${CURSOR}`, otherCase), ["HasState=true,Name="]);
});

test("contextQueryCompletions offers the values of an attribute", () => {
    assert.deepEqual(completed(`**/HasState=${CURSOR}`), ["**/HasState=false", "**/HasState=true"]);
    assert.deepEqual(completed(`HasState=t${CURSOR}rue/*`), ["HasState=true/*"]);
    assert.deepEqual(completed(`HasState=true${CURSOR}`), ["HasState=true"]);
    assert.deepEqual(completed(`ID="board.c${CURSOR}`), ['ID="board.cpu[0]"', 'ID="board.cpu[1]"']);
    assert.deepEqual(completed(`ID=oth${CURSOR}`), ['ID="other.cpu[0]"']);
    assert.deepEqual(completed(`Name=${CURSOR}`), ["Name=board", 'Name="cpu[0]"', 'Name="cpu[1]"']);
    assert.deepEqual(completed(`Unknown=${CURSOR}`), []);
});

test("contextQueryCompletions offers the values of the parent and ancestor attributes", () => {
    const ancestorAttributes = ["ParentName", "AncestorID", "AncestorName"];
    const data = {
        ...QUERY_DATA,
        attributes: [...AGENT_ATTRIBUTES, ...ancestorAttributes],
        contexts: [...QUERY_DATA.contexts, { id: "unnamed" }],
        partContextIds: ["board.cpu[0]"],
    };
    assert.deepEqual(completed(`HasState=true,Anc${CURSOR}`, data), [
        "HasState=true,AncestorID=",
        "HasState=true,AncestorName=",
    ]);
    assert.deepEqual(completed(`AncestorID=${CURSOR}`, data), [
        "AncestorID=board",
        'AncestorID="board.cpu[0]"',
        'AncestorID="board.cpu[1]"',
        'AncestorID="other.cpu[0]"',
        "AncestorID=unnamed",
    ]);
    const names = ["board", '"cpu[0]"', '"cpu[1]"', "unnamed"];
    assert.deepEqual(
        completed(`ParentName=${CURSOR}`, data),
        names.map((n) => `ParentName=${n}`),
    );
    assert.deepEqual(
        completed(`AncestorName=${CURSOR}`, data),
        names.map((n) => `AncestorName=${n}`),
    );
});

// Like Simics with OS awareness: the hardware first, also when a software
// context sorts before it, then the software of both software objects.
const SOFTWARE_DATA: ContextQueryData = {
    attributes: [...AGENT_ATTRIBUTES, "ProcessID", "CreatorID", "AncestorName", "OwnerName"],
    contexts: [
        { id: "qsp", name: "qsp" },
        { id: "qsp.core[10]", name: "core[10]" },
        { id: "qsp.core[2]", name: "core[2]" },
        { id: "qsp.software", name: "software", software: true },
        { id: "nt0.ctx10", name: "Linux", software: true },
        { id: "nt0.ctx2", name: "bash", software: true },
        { id: "other.software", name: "software", software: true },
        { id: "nt1.ctx1", name: "core[2]", software: true },
        { id: "nt1.ctx3", software: true },
    ],
};
const HARDWARE_IDS = ["qsp", '"qsp.core[2]"', '"qsp.core[10]"'];
const SOFTWARE_IDS = ['"nt0.ctx2"', '"nt0.ctx10"', '"nt1.ctx1"', '"nt1.ctx3"', '"other.software"', '"qsp.software"'];

test("contextQueryCompletions offers the IDs of software contexts after the others", () => {
    const values = [...HARDWARE_IDS, ...SOFTWARE_IDS];
    for (const attribute of ["ID", "ParentID", "ProcessID", "CreatorID"]) {
        assert.deepEqual(
            completed(`${attribute}=${CURSOR}`, SOFTWARE_DATA),
            values.map((v) => `${attribute}=${v}`),
        );
    }
    assert.deepEqual(completed(`ID="nt0.ctx${CURSOR}`, SOFTWARE_DATA), ['ID="nt0.ctx2"', 'ID="nt0.ctx10"']);
});

// "core[2]" is also the name of a core, so it is not a software name.
test("contextQueryCompletions offers the names that only software contexts have after the others", () => {
    assert.deepEqual(completed(`Name=${CURSOR}`, SOFTWARE_DATA), [
        'Name="core[2]"',
        'Name="core[10]"',
        "Name=qsp",
        "Name=Linux",
        "Name=bash",
        "Name=software",
    ]);
    const withIds = ['"core[2]"', '"core[10]"', "qsp", "Linux", "bash", '"nt1.ctx3"', "software"];
    for (const attribute of ["AncestorName", "OwnerName"]) {
        assert.deepEqual(
            completed(`${attribute}=${CURSOR}`, SOFTWARE_DATA),
            withIds.map((v) => `${attribute}=${v}`),
        );
    }
    assert.deepEqual(completed(CURSOR, SOFTWARE_DATA).slice(-3), ["Linux", "bash", "software"]);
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
const CORE_THREAD = "board.cpu[0].thread";
const UNKNOWN = "memory";
const RUN_CONTROL: Record<string, { Name?: string; ProcessID?: string }> = {
    [CORE]: { Name: "cpu[0]", ProcessID: CORE },
    [PROCESS]: { Name: "Kernel", ProcessID: PROCESS },
    [THREAD]: { Name: CORE, ProcessID: PROCESS },
    [CORE_THREAD]: { Name: "thread", ProcessID: CORE },
};
const ORDER = [CORE, PROCESS, THREAD, CORE_THREAD];
const matches = (ids: string[]) => contextQueryMatches(ids, (id) => RUN_CONTROL[id], ORDER);

test("contextQueryMatches orders the contexts and tells which have their own memory map", () => {
    assert.deepEqual(matches([THREAD, UNKNOWN, CORE, THREAD]), [
        { id: CORE, name: "cpu[0]", ownMemoryMap: true },
        { id: THREAD, name: CORE, ownMemoryMap: false, processId: PROCESS },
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
        `Selects 2 contexts; the symbol file is added to 1 of them, 1 uses the symbol files of ${PROCESS}`,
    );
    assert.equal(
        describe([CORE, THREAD, CORE_THREAD]),
        "Selects 3 contexts; the symbol file is added to 1 of them, 2 use the symbol files of 2 other contexts",
    );
    assert.equal(
        describe([THREAD]),
        `Selects 1 context, but the symbol file is not added to it: it uses the symbol files of ${PROCESS}; select ${PROCESS} instead`,
    );
    assert.equal(
        describe([THREAD, CORE_THREAD]),
        "Selects 2 contexts, but the symbol file is added to none of them: they use the symbol files of 2 other contexts; select those instead",
    );
    assert.equal(
        describe([THREAD, UNKNOWN]),
        `Selects 2 contexts, but the symbol file is added to none of them: 1 uses the symbol files of ${PROCESS}; select ${PROCESS} instead`,
    );
    assert.equal(describe([UNKNOWN]), "Selects 1 context");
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

// The agent's refusal counts only for the query it was given, and only when the checks here pass.
test("contextQueryProblems adds the agent's refusal of the typed query", () => {
    const error = "Invalid context query syntax";
    const refused = { query: "Name=x", result: { error, matches: [] } };
    assert.deepEqual(contextQueryProblems(" Name=x ", refused), [
        { start: 1, end: 7, message: `The agent refuses the query: ${error}` },
    ]);
    assert.deepEqual(contextQueryProblems("Name=y", refused), []);
    assert.deepEqual(contextQueryProblems("Name=x", { query: "Name=x", result: { matches: [] } }), []);
    assert.deepEqual(contextQueryProblems("Name=x", undefined), []);
    assert.deepEqual(
        contextQueryProblems("a/", { ...refused, query: "a/" }).map((p) => p.message),
        checkContextQuery("a/").map((p) => p.message),
    );
});

test("contextQueryListing lists the contexts that are not inner ones, up to a limit", () => {
    const inner = (id: string) => ({ id, inner: true });
    const listing = (ids: string[], extra: ContextQueryResult["matches"] = [], max = 10, symbolFile = false) =>
        contextQueryListing({ matches: [...matches(ids), ...extra] }, symbolFile, max);
    assert.deepEqual(listing([CORE, PROCESS, THREAD], [], 2), {
        count: 3,
        listed: matches([CORE, PROCESS]),
        more: 1,
    });
    assert.deepEqual(listing([CORE], [inner("a"), inner("b")]).inner, "and 2 contexts without state inside them");
    assert.deepEqual(listing([], [inner("a")]), {
        count: 1,
        listed: [],
        more: 0,
        inner: "1 context without state inside contexts with state",
    });
    assert.deepEqual(listing([CORE, THREAD], [], 10, true), { count: 1, listed: matches([CORE]), more: 0 });
});

test("applyCompletion replaces the completed part and puts the cursor after it", () => {
    assert.deepEqual(applyCompletion("Name=c/x", { start: 5, end: 6, text: '"cpu[0]"' }), {
        text: 'Name="cpu[0]"/x',
        cursor: 13,
    });
});
