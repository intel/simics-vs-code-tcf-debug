import { test } from "node:test";
import assert from "node:assert/strict";
import { TcfError } from "@/tcf/channel";
import { RunControlContext } from "@/tcf/services/runControl";
import { ContextsChannel, KnownContexts, TargetContexts, contextFullName } from "@/targetContexts";

const CONTEXTS: RunControlContext[] = [
    { ID: "board", Name: "board" },
    { ID: "cpu0", ParentID: "board", ProcessID: "cpu0", Name: "cpu0", HasState: true },
    { ID: "thread1", ParentID: "cpu0", ProcessID: "cpu0", HasState: true },
];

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
