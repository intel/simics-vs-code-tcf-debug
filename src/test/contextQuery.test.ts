import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContextQuery, formatContextQueryProblem } from "@/contextQuery";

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
    ['"a""b"', '"b"'],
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
