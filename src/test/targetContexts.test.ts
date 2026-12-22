import { test } from "node:test";
import assert from "node:assert/strict";
import { TcfError } from "@/tcf/channel";
import { RunControlContext } from "@/tcf/services/runControl";
import { DEFAULT_QUERY_ATTRIBUTES } from "@/contextQuery";
import {
    ContextsChannel,
    KnownContexts,
    TargetContexts,
    contextFullName,
    isInnerContext,
    softwareContextIds,
} from "@/targetContexts";

const CONTEXTS: RunControlContext[] = [
    { ID: "board", Name: "board" },
    { ID: "cpu0", ParentID: "board", ProcessID: "cpu0", Name: "cpu0", HasState: true },
    { ID: "thread1", ParentID: "cpu0", ProcessID: "cpu0", HasState: true },
];

/** CONTEXTS with contexts without state: two register groups below contexts with state, and an empty container. */
const WITH_INNER: RunControlContext[] = [
    ...CONTEXTS,
    { ID: "cpu0.PLREG", ParentID: "cpu0", Name: "PLREG" },
    { ID: "thread1.MSR", ParentID: "thread1", Name: "MSR" },
    { ID: "empty", ParentID: "board", Name: "empty" },
];
const INNER_IDS = ["cpu0.PLREG", "thread1.MSR"];

function known(contexts = CONTEXTS): KnownContexts {
    const byId = new Map(contexts.map((c) => [c.ID, c]));
    return { order: contexts.map((c) => c.ID), get: (id) => byId.get(id) };
}

type Reply = unknown[] | Error;

/** A channel whose commands reply from `replies`, by "Service.command". */
class FakeChannel implements ContextsChannel {
    readonly commands: [string, string, unknown[]][] = [];

    constructor(
        private readonly replies: Record<string, Reply> = {},
        private readonly services = ["RunControl", "ContextQuery"],
    ) {}

    hasService(name: string): boolean {
        return this.services.includes(name);
    }

    command(service: string, command: string, ...args: unknown[]): Promise<unknown[]> {
        this.commands.push([service, command, args]);
        const reply = this.replies[`${service}.${command}`];
        if (reply === undefined) {
            return Promise.reject(new TcfError(`No reply for ${service}.${command}`, undefined, undefined, true));
        }
        return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    }
}

const WITHOUT_CONTEXT_QUERY = ["RunControl"];

test("contextFullName joins the names of the ancestors", () => {
    const { get } = known();
    assert.equal(contextFullName("cpu0", get), "board.cpu0");
    assert.equal(contextFullName("thread1", get), "board.cpu0.thread1");
    assert.equal(contextFullName("unknown", get), "unknown");
});

test("isInnerContext: contexts without state below a context with state", () => {
    const { order, get } = known(WITH_INNER);
    assert.deepEqual(
        order.filter((id) => isInnerContext(id, get)),
        INNER_IDS,
    );
    assert.equal(isInnerContext("unknown", get), false);
});

test("isInnerContext: stops at a cycle of parents", () => {
    const { get } = known([
        { ID: "a", ParentID: "b" },
        { ID: "b", ParentID: "a" },
    ]);
    assert.equal(isInnerContext("a", get), false);
});

test("TargetContexts.list: all known contexts with containers", async () => {
    const channel = new FakeChannel();
    assert.deepEqual(await new TargetContexts(channel, known()).list("all"), [
        { id: "board", name: "board" },
        { id: "cpu0", name: "board.cpu0" },
        { id: "thread1", name: "board.cpu0.thread1" },
    ]);
    assert.deepEqual(channel.commands, []);
});

test("TargetContexts.list: the contexts with state that ContextQuery selects", async () => {
    const channel = new FakeChannel({ "ContextQuery.query": [["thread1", "other"]] });
    assert.deepEqual(await new TargetContexts(channel, known()).list("stateful"), [
        { id: "thread1", name: "board.cpu0.thread1" },
        { id: "other", name: "other" },
    ]);
    assert.deepEqual(channel.commands, [["ContextQuery", "query", ["HasState=true"]]]);
});

test("TargetContexts.list: the known contexts with state without ContextQuery", async () => {
    const expected = [
        { id: "cpu0", name: "board.cpu0" },
        { id: "thread1", name: "board.cpu0.thread1" },
    ];
    const channel = new FakeChannel({}, WITHOUT_CONTEXT_QUERY);
    assert.deepEqual(await new TargetContexts(channel, known()).list("stateful"), expected);
    assert.deepEqual(await new TargetContexts(undefined, known()).list("stateful"), expected);
    assert.deepEqual(channel.commands, []);
});

// As the Simics agent with OS awareness reports them: a core, a process
// (a container without state) and a thread whose symbol group is its process.
// The register groups CPUID and MSR, which the Simics agent adds below a
// core, are their own symbol group, but cannot be suspended.
const SYMBOL_GROUPS: RunControlContext[] = [
    { ID: "board", Name: "board" },
    { ID: "cpu0", ParentID: "board", Name: "cpu0", HasState: true, SymbolsGroup: "cpu0", CanSuspend: true },
    { ID: "proc", ParentID: "board", Name: "sh", IsContainer: true, SymbolsGroup: "proc", CanSuspend: true },
    { ID: "thread", ParentID: "proc", Name: "sh", HasState: true, SymbolsGroup: "proc", CanSuspend: true },
    { ID: "cpu0.CPUID", ParentID: "cpu0", Name: "CPUID", SymbolsGroup: "cpu0.CPUID" },
    { ID: "cpu0.MSR", ParentID: "cpu0", Name: "MSR", SymbolsGroup: "cpu0.MSR", CanSuspend: false },
];

test("TargetContexts.list: the contexts that are their own symbol group", async () => {
    const expected = [
        { id: "cpu0", name: "board.cpu0" },
        { id: "proc", name: "board.sh" },
    ];
    const channel = new FakeChannel({ "ContextQuery.query": [["cpu0", "thread"]] });
    assert.deepEqual(await new TargetContexts(channel, known(SYMBOL_GROUPS)).list("symbolGroups"), expected);
    assert.deepEqual(await new TargetContexts(undefined, known(SYMBOL_GROUPS)).list("symbolGroups"), expected);
    assert.deepEqual(channel.commands, []);
});

test("TargetContexts.list: no symbol groups without SymbolsGroup", async () => {
    assert.deepEqual(await new TargetContexts(undefined, known()).list("symbolGroups"), []);
});

test("TargetContexts.list: rejects a wrong ContextQuery reply", async () => {
    const channel = new FakeChannel({ "ContextQuery.query": [[1]] });
    await assert.rejects(new TargetContexts(channel, known()).list("stateful"), /Invalid ContextQuery.query response/);
});

test("TargetContexts.queryData: the known contexts and default attributes without ContextQuery", async () => {
    const expected = {
        attributes: DEFAULT_QUERY_ATTRIBUTES,
        contexts: [
            { id: "board", name: "board" },
            { id: "cpu0", name: "cpu0" },
            { id: "thread1", name: undefined },
        ],
    };
    const channel = new FakeChannel({}, WITHOUT_CONTEXT_QUERY);
    assert.deepEqual(await new TargetContexts(channel, known()).queryData("/board"), expected);
    assert.deepEqual(await new TargetContexts(undefined, known()).queryData("/board"), expected);
    assert.deepEqual(channel.commands, []);
});

test("TargetContexts.queryData: the agent's attributes and the contexts of the part", async () => {
    const attributes = ["ID", "Name", "HasState"];
    const channel = new FakeChannel({
        "ContextQuery.getAttrNames": [attributes],
        "ContextQuery.query": [["cpu0"]],
    });
    const data = await new TargetContexts(channel, known()).queryData("/board");
    assert.deepEqual(data.attributes, attributes);
    assert.deepEqual(data.partContextIds, ["cpu0"]);
    assert.deepEqual(channel.commands, [
        ["ContextQuery", "getAttrNames", []],
        ["ContextQuery", "query", ["/board/*"]],
    ]);
});

test("TargetContexts.queryData: keeps the defaults when the agent fails", async () => {
    const channel = new FakeChannel({
        "ContextQuery.getAttrNames": new TcfError("failed"),
        "ContextQuery.query": new TcfError("failed"),
    });
    const data = await new TargetContexts(channel, known()).queryData("/board");
    assert.deepEqual(data.attributes, DEFAULT_QUERY_ATTRIBUTES);
    assert.equal(data.partContextIds, undefined);
});

test("TargetContexts.queryData: no part query for an empty parent", async () => {
    const channel = new FakeChannel({ "ContextQuery.getAttrNames": [["ID"]] });
    const data = await new TargetContexts(channel, known()).queryData("");
    assert.equal(data.partContextIds, undefined);
    assert.deepEqual(channel.commands, [["ContextQuery", "getAttrNames", []]]);
});

test("TargetContexts.queryData: leaves out contexts without state inside a context with state", async () => {
    const data = await new TargetContexts(undefined, known(WITH_INNER)).queryData("");
    assert.deepEqual(
        data.contexts.map((c) => c.id),
        ["board", "cpu0", "thread1", "empty"],
    );
});

test("TargetContexts.queryData: with a filter, the contexts of the list and their ancestors", async () => {
    const contexts = [
        ...SYMBOL_GROUPS,
        {
            ID: "board.PLREG",
            ParentID: "board",
            Name: "Platform Registers",
            IsContainer: true,
            SymbolsGroup: "board.PLREG",
        },
    ];
    const data = await new TargetContexts(undefined, known(contexts)).queryData("", "symbolGroups");
    assert.deepEqual(
        data.contexts.map((c) => c.id),
        ["board", "cpu0", "proc"],
    );
});

// As the Simics agent with OS awareness reports them, with two software
// objects: the hardware and the software objects are their own CPUGroup, as
// are the register groups below a core; the OS awareness nodes have the core
// they run on.
const CORE = "qsp.core[0]";
const SOFTWARE: RunControlContext[] = [
    { ID: "qsp", Name: "qsp", CPUGroup: "qsp" },
    { ID: CORE, ParentID: "qsp", Name: "core[0]", HasState: true, CPUGroup: CORE },
    { ID: `${CORE}.MSR`, ParentID: CORE, Name: "MSR", CPUGroup: `${CORE}.MSR` },
    { ID: "qsp.mem", ParentID: "qsp", Name: "mem", CPUGroup: "qsp.mem" },
    { ID: "qsp.software", ParentID: "qsp", Name: "software", CPUGroup: "qsp.software" },
    { ID: "nt0.ctx0", ParentID: "qsp.software", Name: "Linux", CPUGroup: CORE },
    { ID: "nt0.ctx1", ParentID: "nt0.ctx0", Name: "Kernel", CPUGroup: CORE },
    { ID: "nt0.ctx7", ParentID: "nt0.ctx1", Name: "swapper", HasState: true, CPUGroup: CORE },
    { ID: "qsp.other.software", ParentID: "qsp", Name: "other.software", CPUGroup: "qsp.other.software" },
    { ID: "nt1.ctx0", ParentID: "qsp.other.software", Name: "Linux", CPUGroup: CORE },
];
const SOFTWARE_IDS = ["qsp.software", "nt0.ctx0", "nt0.ctx1", "nt0.ctx7", "qsp.other.software", "nt1.ctx0"];

test("softwareContextIds: the contexts on another CPUGroup and the parents of their trees", () => {
    const { order, get } = known(SOFTWARE);
    assert.deepEqual([...softwareContextIds(order, get)].sort(), [...SOFTWARE_IDS].sort());
});

test("softwareContextIds: none without CPUGroup", () => {
    const { order, get } = known(WITH_INNER);
    assert.deepEqual([...softwareContextIds(order, get)], []);
});

test("TargetContexts.queryData: marks the software contexts", async () => {
    const data = await new TargetContexts(undefined, known(SOFTWARE)).queryData("");
    assert.deepEqual(
        data.contexts.filter((c) => c.software).map((c) => c.id),
        SOFTWARE_IDS,
    );
    assert.ok(data.contexts.filter((c) => !c.software).every((c) => !("software" in c)));
});

test("TargetContexts.runQuery: marks the contexts without state inside a context with state", async () => {
    const ids = WITH_INNER.map((c) => c.ID);
    const channel = new FakeChannel({ "ContextQuery.query": [ids] });
    const { matches } = await new TargetContexts(channel, known(WITH_INNER)).runQuery("**");
    assert.deepEqual(
        matches.map((m) => m.id),
        ids,
    );
    assert.deepEqual(
        matches.filter((m) => m.inner).map((m) => m.id),
        INNER_IDS,
    );
});

test("TargetContexts.runQuery: the selected contexts in the known order", async () => {
    const query = "HasState=true";
    const channel = new FakeChannel({ "ContextQuery.query": [["thread1", "other", "cpu0"]] });
    assert.deepEqual(await new TargetContexts(channel, known()).runQuery(query), {
        matches: [
            { id: "cpu0", name: "cpu0", ownMemoryMap: true },
            { id: "thread1", ownMemoryMap: false, processId: "cpu0" },
            { id: "other" },
        ],
    });
    assert.deepEqual(channel.commands, [["ContextQuery", "query", [query]]]);
});

test("TargetContexts.runQuery: the agent's reason to refuse the query", async () => {
    const reason = "Invalid query syntax";
    const channel = new FakeChannel({
        "ContextQuery.query": new TcfError("failed", undefined, { Format: reason }),
    });
    assert.deepEqual(await new TargetContexts(channel, known()).runQuery("="), { error: reason, matches: [] });
});

test("TargetContexts.runQuery: fails without ContextQuery or a usable reply", async () => {
    const noService = /does not provide the ContextQuery service/;
    await assert.rejects(new TargetContexts(undefined, known()).runQuery("*"), noService);
    await assert.rejects(
        new TargetContexts(new FakeChannel({}, WITHOUT_CONTEXT_QUERY), known()).runQuery("*"),
        noService,
    );
    await assert.rejects(new TargetContexts(new FakeChannel(), known()).runQuery("*"), /No reply/);
    const wrongReply = new FakeChannel({ "ContextQuery.query": ["cpu0"] });
    await assert.rejects(new TargetContexts(wrongReply, known()).runQuery("*"), /Invalid ContextQuery.query response/);
});
