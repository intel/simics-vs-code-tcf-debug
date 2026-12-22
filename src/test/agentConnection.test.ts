import { test } from "node:test";
import assert from "node:assert/strict";
import * as net from "net";
import { DEFAULT_QUERY_ATTRIBUTES } from "@/contextQuery";
import { MessageReader, encodeMessage } from "@/tcf/channel";
import { RunControlContext } from "@/tcf/services/runControl";
import {
    AgentConnection,
    AgentConnections,
    DEFAULT_PORT,
    DEFAULT_TIMEOUT_MS,
    agentEndpoint,
    connectionReader,
} from "@/launchSettings/agentConnection";
import type { AgentConnectionState } from "@/launchSettings/targetAccess";

const LOCALHOST = "127.0.0.1";
const TIMEOUT_MS = 5000;
const HAS_STATE_QUERY = "HasState=true";

const CONTEXTS: RunControlContext[] = [
    { ID: "board", Name: "board", IsContainer: true },
    { ID: "cpu0", ParentID: "board", Name: "cpu0", HasState: true, SymbolsGroup: "cpu0", CanSuspend: true },
    { ID: "cpu1", ParentID: "board", Name: "cpu1", HasState: true, SymbolsGroup: "cpu1", CanSuspend: true },
    { ID: "proc", ParentID: "board", Name: "proc", IsContainer: true, SymbolsGroup: "proc", CanSuspend: true },
    { ID: "thread", ParentID: "proc", Name: "thread", HasState: true, SymbolsGroup: "proc", CanSuspend: true },
];

interface FakeAgentOptions {
    services?: string[];
    /** Commands, as "Service.command", that get no reply. */
    silent?: string[];
}

/** A TCF agent on a local port that answers RunControl and ContextQuery from `contexts`. */
class FakeAgent {
    /** The commands received, as "Service.command". */
    readonly commands: string[] = [];
    contexts = CONTEXTS;
    private readonly server: net.Server;
    private readonly sockets = new Set<net.Socket>();
    private readonly waiters: { name: string; resolve(): void }[] = [];

    private constructor(private readonly options: FakeAgentOptions) {
        this.server = net.createServer((socket) => this.accept(socket));
    }

    static async start(options: FakeAgentOptions = {}): Promise<FakeAgent> {
        const agent = new FakeAgent(options);
        await new Promise<void>((resolve) => agent.server.listen(0, LOCALHOST, resolve));
        return agent;
    }

    get port(): number {
        return (this.server.address() as net.AddressInfo).port;
    }

    /** Resolves once the command `name` ("Service.command") has been received. */
    received(name: string): Promise<void> {
        return this.commands.includes(name)
            ? Promise.resolve()
            : new Promise((resolve) => this.waiters.push({ name, resolve }));
    }

    /** Drops the connections of the clients, as an agent that exits. */
    dropConnections(): void {
        this.sockets.forEach((s) => s.destroy());
    }

    async stop(): Promise<void> {
        this.dropConnections();
        await new Promise<void>((resolve, reject) => this.server.close((err) => (err ? reject(err) : resolve())));
    }

    private accept(socket: net.Socket): void {
        this.sockets.add(socket);
        socket.on("close", () => this.sockets.delete(socket));
        const reader = new MessageReader({
            message: (fields) => {
                if (fields[0] === "C") {
                    this.answer(
                        socket,
                        fields[1],
                        fields[2],
                        fields[3],
                        fields.slice(4).map((f) => JSON.parse(f)),
                    );
                }
            },
            endOfStream: () => socket.end(),
            error: () => undefined,
        });
        socket.on("data", (data) => reader.push(data as Buffer));
        socket.on("error", () => undefined);
        const services = this.options.services ?? ["Locator", "RunControl", "ContextQuery"];
        socket.write(encodeMessage(["E", "Locator", "Hello", JSON.stringify(services)]));
    }

    private answer(socket: net.Socket, token: string, service: string, command: string, args: unknown[]): void {
        const name = `${service}.${command}`;
        this.commands.push(name);
        this.waiters.filter((w) => w.name === name).forEach((w) => w.resolve());
        if (this.options.silent?.includes(name)) {
            return;
        }
        let result: unknown;
        if (name === "RunControl.getChildren") {
            result = this.contexts.filter((c) => (c.ParentID ?? null) === args[0]).map((c) => c.ID);
        } else if (name === "RunControl.getContext") {
            result = this.contexts.find((c) => c.ID === args[0]);
        } else if (name === "ContextQuery.query" && args[0] === HAS_STATE_QUERY) {
            result = this.contexts.filter((c) => c.HasState).map((c) => c.ID);
        } else {
            socket.write(encodeMessage(["N", token]));
            return;
        }
        socket.write(encodeMessage(["R", token, "null", JSON.stringify(result)]));
    }
}

/** Returns a connection to `agent`, the states it reports, and a way to wait for the next one. */
function connectionTo(agent: FakeAgent | number, timeoutMs = TIMEOUT_MS) {
    const states: AgentConnectionState[] = [];
    const waiters: ((state: AgentConnectionState) => void)[] = [];
    const port = typeof agent === "number" ? agent : agent.port;
    const connection = new AgentConnection(
        { address: `${LOCALHOST}:${port}`, host: LOCALHOST, port, timeoutMs },
        (state) => {
            states.push(state);
            waiters.splice(0).forEach((w) => w(state));
        },
    );
    const nextState = () => new Promise<AgentConnectionState>((resolve) => waiters.push(resolve));
    return { connection, states, nextState };
}

/** Returns a port that nothing listens on. */
async function unusedPort(): Promise<number> {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve));
    const { port } = server.address() as net.AddressInfo;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    return port;
}

test("agentEndpoint has the defaults of the debug session", () => {
    assert.deepEqual(agentEndpoint({}), {
        address: `localhost:${DEFAULT_PORT}`,
        host: "localhost",
        port: DEFAULT_PORT,
        timeoutMs: DEFAULT_TIMEOUT_MS,
    });
    const port = 1600;
    const connectTimeout = 500;
    assert.deepEqual(agentEndpoint({ host: "target", port, connectTimeout }), {
        address: `target:${port}`,
        host: "target",
        port,
        timeoutMs: connectTimeout,
    });
});

test("AgentConnection reads the contexts after connecting and answers from them", async () => {
    const agent = await FakeAgent.start();
    const { connection, states } = connectionTo(agent);
    try {
        await connection.connect();
        assert.deepEqual(states, [{ state: "connecting" }, { state: "connected", contexts: CONTEXTS.length }]);
        assert.deepEqual(await connection.list(), [
            { id: "cpu0", name: "board.cpu0" },
            { id: "cpu1", name: "board.cpu1" },
            { id: "proc", name: "board.proc" },
        ]);
        assert.deepEqual(
            (await connection.queryData("")).contexts.map((c) => c.id),
            ["board", "cpu0", "cpu1", "proc"],
        );
        assert.deepEqual(
            (await connection.runQuery(HAS_STATE_QUERY)).matches.map((m) => m.id),
            ["cpu0", "cpu1", "thread"],
        );
    } finally {
        connection.close();
        await agent.stop();
    }
});

test("AgentConnection only reads from the agent", async () => {
    const agent = await FakeAgent.start();
    const { connection } = connectionTo(agent);
    try {
        await connection.connect();
        await connection.list();
        await connection.queryData("board");
        await connection.runQuery(HAS_STATE_QUERY);
        await connection.readAgain();
    } finally {
        connection.close();
        await agent.stop();
    }
    const reads = [
        "RunControl.getChildren",
        "RunControl.getContext",
        "ContextQuery.getAttrNames",
        "ContextQuery.query",
    ];
    assert.deepEqual(
        agent.commands.filter((c) => !reads.includes(c)),
        [],
    );
});

test("AgentConnection reads the contexts again on request", async () => {
    const agent = await FakeAgent.start();
    const { connection, states } = connectionTo(agent);
    try {
        await connection.connect();
        agent.contexts = CONTEXTS.slice(0, 2);
        await connection.connect();
        assert.deepEqual(connection.state, { state: "connected", contexts: CONTEXTS.length });
        await connection.readAgain();
        assert.deepEqual(connection.state, { state: "connected", contexts: 2 });
        assert.deepEqual(await connection.list(), [{ id: "cpu0", name: "board.cpu0" }]);
        assert.equal(states.filter((s) => s.state === "connecting").length, 1);
    } finally {
        connection.close();
        await agent.stop();
    }
});

test("AgentConnection without RunControl has no contexts", async () => {
    const agent = await FakeAgent.start({ services: ["Locator"] });
    const { connection } = connectionTo(agent);
    try {
        await connection.connect();
        assert.deepEqual(connection.state, { state: "connected", contexts: 0 });
        assert.deepEqual(await connection.list(), []);
    } finally {
        connection.close();
        await agent.stop();
    }
});

test("AgentConnection reports a failed connection", async () => {
    const port = await unusedPort();
    const { connection, states } = connectionTo(port);
    await connection.connect();
    assert.equal(states[0].state, "connecting");
    const failed = connection.state;
    assert.equal(failed.state, "failed");
    assert.match(failed.state === "failed" ? failed.error : "", new RegExp(`${LOCALHOST}:${port}`));
    await assert.rejects(connection.list(), /Not connected to the TCF agent/);
});

test("AgentConnection reports an invalid port", async () => {
    const connection = new AgentConnection(agentEndpoint({ port: "x" }));
    await connection.connect();
    assert.deepEqual(connection.state, { state: "failed", error: "Invalid port in localhost:x" });
});

// The timers are mocked, so that only the reply timeout runs out, never the connect timeout.
test("AgentConnection fails when the agent does not reply in time", async (t) => {
    const agent = await FakeAgent.start({ silent: ["RunControl.getChildren"] });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { connection } = connectionTo(agent);
    try {
        const connecting = connection.connect();
        await agent.received("RunControl.getChildren");
        t.mock.timers.tick(TIMEOUT_MS);
        await connecting;
        assert.deepEqual(connection.state, {
            state: "failed",
            error: `RunControl.getChildren: no reply within ${TIMEOUT_MS} ms`,
        });
    } finally {
        connection.close();
        await agent.stop();
    }
});

test("AgentConnection reports a lost connection and connects again on request", async () => {
    const agent = await FakeAgent.start();
    const { connection, nextState } = connectionTo(agent);
    try {
        await connection.connect();
        const lost = nextState();
        agent.dropConnections();
        assert.deepEqual(await lost, { state: "failed", error: "The agent closed the connection." });
        await connection.readAgain();
        assert.deepEqual(connection.state, { state: "connected", contexts: CONTEXTS.length });
    } finally {
        connection.close();
        await agent.stop();
    }
});

// Typing a query must not make the editor connect over and over.
test("connectionReader connects again after a failure only to list the contexts", async () => {
    const agent = await FakeAgent.start();
    const { connection, states, nextState } = connectionTo(agent);
    const reader = connectionReader(connection);
    try {
        await connection.connect();
        const lost = nextState();
        agent.dropConnections();
        await lost;
        const connects = () => states.filter((s) => s.state === "connecting").length;
        assert.deepEqual(await reader.queryData(""), { attributes: DEFAULT_QUERY_ATTRIBUTES, contexts: [] });
        assert.equal(await reader.runQuery(HAS_STATE_QUERY), undefined);
        assert.equal(connects(), 1);
        assert.deepEqual(
            (await reader.list()).map((c) => c.id),
            ["cpu0", "cpu1", "proc"],
        );
        assert.equal(connects(), 2);
    } finally {
        connection.close();
        await agent.stop();
    }
});

test("AgentConnection reports nothing after it is closed", async () => {
    const agent = await FakeAgent.start();
    const { connection, states } = connectionTo(agent);
    try {
        const connecting = connection.connect();
        connection.close();
        await connecting;
        assert.deepEqual(states, [{ state: "connecting" }]);
    } finally {
        await agent.stop();
    }
});

test("AgentConnections keeps one connection per address and closes unused ones", async () => {
    const agent = await FakeAgent.start();
    const changed: string[] = [];
    const connections = new AgentConnections((address) => changed.push(address));
    const endpoint = agentEndpoint({ host: LOCALHOST, port: agent.port });
    try {
        const connection = connections.open(endpoint);
        assert.equal(connections.open(endpoint), connection);
        assert.equal(connections.get(endpoint.address), connection);
        await connection.connect();
        assert.deepEqual(connection.state, { state: "connected", contexts: CONTEXTS.length });
        assert.deepEqual(changed, [endpoint.address, endpoint.address]);

        connections.closeUnused([endpoint.address, "other:1534"]);
        assert.equal(connections.get(endpoint.address), connection);
        connections.closeUnused(["other:1534"]);
        assert.equal(connections.get(endpoint.address), undefined);
        await assert.rejects(connection.list(), /Not connected/);
        assert.notEqual(connections.open(endpoint), connection);
    } finally {
        connections.closeAll();
        await agent.stop();
    }
});
