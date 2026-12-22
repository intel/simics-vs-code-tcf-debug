import { randomBytes } from "crypto";
import { Edit } from "jsonc-parser";
import * as path from "path";
import * as vscode from "vscode";
import {
    DEBUG_TYPE,
    LaunchConfiguration,
    addConfiguration,
    detectFormatting,
    duplicateConfiguration,
    readConfigurations,
    removeConfiguration,
    removeConfigurations,
    setValue,
} from "./launchJson";
import { isContextSession } from "@/contextSessionManager";
import { contextQueryData, listSymbolContexts, runContextQuery } from "@/contextPicker";
import type { TargetContext } from "@/contextChoices";
import { AgentConnections, AgentEndpoint, ContextReader, agentEndpoint, connectionReader } from "./agentConnection";
import { Reply, ReplyMessage, RequestMessage, StateMessage, WebviewMessage } from "./protocol";
import { Field, agentAddress, fieldPath, launchFields, launchTemplate, valueAtPath } from "./schema";
import {
    AgentConnectionState,
    TARGET_ACCESS_KEY,
    allowedAgents,
    contextSource,
    readableAgents,
    withTargetAccess,
} from "./targetAccess";

/** Must match "customEditors" in package.json. */
export const LAUNCH_SETTINGS_VIEW_TYPE = "simics-target-debug.launchSettings";
const OPEN_SETTINGS = "simics-target-debug.openSettings";

const NEW_LAUNCH_JSON = '{\n    "version": "0.2.0",\n    "configurations": []\n}\n';

const tcfSessions = new Set<vscode.DebugSession>();
/** Agents started from the form, each kept until VS Code has started the session or failed. */
const startingAgents: string[] = [];
const debuggingChanged = new vscode.EventEmitter<void>();

/** Agents with a running session, see agentAddress. */
function sessionAgents(): string[] {
    return [...tcfSessions].map((s) => agentAddress(s.configuration));
}

/** Agents with a running or starting session, see agentAddress. */
function busyAgents(): string[] {
    return [...new Set([...sessionAgents(), ...startingAgents])];
}

export function registerLaunchSettings(context: vscode.ExtensionContext): void {
    const packageJson: unknown = context.extension.packageJSON;
    const provider = new LaunchSettingsEditorProvider(
        context.extensionUri,
        context.workspaceState,
        launchFields(packageJson, DEBUG_TYPE),
        launchTemplate(packageJson, DEBUG_TYPE),
    );
    context.subscriptions.push(
        provider,
        vscode.window.registerCustomEditorProvider(LAUNCH_SETTINGS_VIEW_TYPE, provider, {
            supportsMultipleEditorsPerDocument: true,
        }),
        vscode.commands.registerCommand("simics-target-debug.openLaunchSettings", openLaunchSettings),
        vscode.commands.registerCommand("simics-target-debug.openLaunchJson", openLaunchJson),
        vscode.debug.onDidStartDebugSession((session) => {
            if (session.type === DEBUG_TYPE && !isContextSession(session)) {
                tcfSessions.add(session);
                debuggingChanged.fire();
            }
        }),
        vscode.debug.onDidTerminateDebugSession((session) => {
            if (tcfSessions.delete(session)) {
                debuggingChanged.fire();
            }
        }),
        debuggingChanged,
    );
}

/**
 * Opens launch.json in the form. From an editor title button the file is
 * given, from the Command Palette the user picks a workspace folder.
 */
async function openLaunchSettings(uri?: unknown): Promise<void> {
    const target = uri instanceof vscode.Uri ? uri : await pickLaunchJson();
    if (target) {
        await vscode.commands.executeCommand("vscode.openWith", target, LAUNCH_SETTINGS_VIEW_TYPE);
    }
}

async function openLaunchJson(uri?: unknown): Promise<void> {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const target = uri instanceof vscode.Uri ? uri : input instanceof vscode.TabInputCustom ? input.uri : undefined;
    if (target) {
        await vscode.commands.executeCommand("vscode.openWith", target, "default");
    }
}

/** The launch.json of a workspace folder, created if it does not exist. */
async function pickLaunchJson(): Promise<vscode.Uri | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
        void vscode.window.showErrorMessage("Open a folder to edit its launch configurations.");
        return undefined;
    }
    const folder =
        folders.length === 1
            ? folders[0]
            : await vscode.window.showWorkspaceFolderPick({ placeHolder: "Folder whose launch.json to edit" });
    if (!folder) {
        return undefined;
    }
    const uri = vscode.Uri.joinPath(folder.uri, ".vscode", "launch.json");
    try {
        await vscode.workspace.fs.stat(uri);
    } catch {
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(folder.uri, ".vscode"));
        await vscode.workspace.fs.writeFile(uri, Buffer.from(NEW_LAUNCH_JSON));
    }
    return uri;
}

/**
 * Shows the simics-target-debug configurations of a launch.json as a form. The text
 * document is the only state: every change is applied to it and saved, and
 * every change of it, also from a text editor, updates the form.
 */
class LaunchSettingsEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
    /** The open editors, to post their state and to know the agents they use. */
    private readonly editors = new Set<{ document: vscode.TextDocument; post: () => Promise<void> }>();
    /** The editor's own connections to agents, to allowed agents that an open editor uses. */
    private readonly connections = new AgentConnections(() => this.postAll());

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly workspaceState: vscode.Memento,
        private readonly fields: Field[],
        private readonly template: Record<string, unknown>,
    ) {}

    dispose(): void {
        this.connections.closeAll();
    }

    private postAll(): void {
        this.editors.forEach((e) => void e.post());
    }

    /** Returns the agent addresses the editor may connect to by itself (Target Access). */
    private allowedAgents(): string[] {
        return allowedAgents(this.workspaceState.get(TARGET_ACCESS_KEY));
    }

    /**
     * Connects to the allowed agents that a configuration in an open editor
     * connects to, and closes the connections to all other agents.
     */
    private updateConnections(): void {
        const allowed = new Set(this.allowedAgents());
        const used = new Map<string, AgentEndpoint>();
        for (const { document } of this.editors) {
            for (const config of readConfigurations(document.getText()).configurations ?? []) {
                const endpoint = agentEndpoint(config.values);
                if (allowed.has(endpoint.address) && !used.has(endpoint.address)) {
                    used.set(endpoint.address, endpoint);
                }
            }
        }
        this.connections.closeUnused(used.keys());
        used.forEach((endpoint) => this.connections.open(endpoint));
    }

    /** Returns the state of the connections to the agents of `configurations`. */
    private connectionStates(configurations: LaunchConfiguration[]): Record<string, AgentConnectionState> {
        const states: Record<string, AgentConnectionState> = {};
        for (const config of configurations) {
            const address = agentAddress(config.values);
            const connection = this.connections.get(address);
            if (connection) {
                states[address] = connection.state;
            }
        }
        return states;
    }

    /**
     * Returns the agent of the configuration at `index` named `name`, and what
     * reads its contexts if anything may (see contextSource). Returns
     * undefined if launch.json no longer has the configuration.
     */
    private contextReader(
        document: vscode.TextDocument,
        index: number,
        name: string,
    ): { agent: string; reader?: ContextReader } | undefined {
        const config = readConfigurations(document.getText()).configurations?.find(
            (c) => c.index === index && c.name === name,
        );
        if (!config) {
            return undefined;
        }
        const endpoint = agentEndpoint(config.values);
        const agent = endpoint.address;
        const source = contextSource(agent, sessionAgents(), this.allowedAgents());
        const session = source === "session" ? agentSessionTo(agent) : undefined;
        if (session) {
            return { agent, reader: sessionReader(session) };
        }
        return source === "connection"
            ? { agent, reader: connectionReader(this.connections.open(endpoint)) }
            : { agent };
    }

    /** Returns the reply to a request of the form, with the error if answering it fails. */
    private async answer(document: vscode.TextDocument, message: RequestMessage): Promise<ReplyMessage> {
        let reply: Reply<unknown>;
        try {
            reply = await this.replyTo(document, message);
        } catch (err) {
            reply = { error: err instanceof Error ? err.message : String(err) };
        }
        return { type: message.type, requestId: message.requestId, ...reply } as ReplyMessage;
    }

    private async replyTo(document: vscode.TextDocument, message: RequestMessage): Promise<Reply<unknown>> {
        const found = this.contextReader(document, message.index, message.name);
        switch (message.type) {
            case "listContexts":
                return this.listContexts(found, message.idsOnly);
            case "contextQueryData":
                return {
                    value: await (found?.reader?.queryData(message.parentQuery) ??
                        contextQueryData(undefined, message.parentQuery)),
                };
            case "runContextQuery":
                return { value: await found?.reader?.runQuery(message.query) };
        }
    }

    /** Returns the contexts of the configuration's agent, or why they cannot be listed. */
    private async listContexts(
        found: { agent: string; reader?: ContextReader } | undefined,
        idsOnly: boolean,
    ): Promise<Reply<TargetContext[]>> {
        if (!found) {
            return { error: "launch.json changed while you edited it, please try again." };
        }
        if (!found.reader) {
            return {
                error: `Start a Simics Target Debug session to ${found.agent}, or allow Target Access to it, to pick from its contexts.`,
            };
        }
        try {
            return { value: await found.reader.list() };
        } catch (err) {
            return {
                error: `Could not list TCF contexts, type their ${idsOnly ? "IDs" : "IDs or names"}: ${err instanceof Error ? err.message : String(err)}`,
            };
        }
    }

    resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
        const webview = panel.webview;
        setWebviewHtml(webview, this.extensionUri, "launchSettings.js", "TCF Launch Configurations");

        let select: number | undefined;
        let generation = 0;
        const post = async () => {
            const current = ++generation;
            const result = readConfigurations(document.getText());
            const configurations = result.configurations ?? [];
            const message: StateMessage = {
                type: "state",
                fields: this.fields,
                configurations,
                error: result.error,
                select,
                missingPaths: [],
                busyAgents: busyAgents(),
                readableAgents: readableAgents(sessionAgents(), this.allowedAgents()),
                allowedAgents: this.allowedAgents(),
                agentConnections: this.connectionStates(configurations),
            };
            select = undefined;
            message.missingPaths = await missingPaths(
                configurations,
                this.fields,
                vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath,
            );
            // A newer state may have been posted while this one waited for the file system.
            if (current === generation) {
                void webview.postMessage(message);
            }
        };
        const editor = { document, post };
        this.editors.add(editor);
        this.updateConnections();
        // One change at a time, each one is computed from the text the one before left.
        let queue = Promise.resolve();
        const subscriptions = [
            debuggingChanged.event(() => void post()),
            vscode.workspace.onDidChangeTextDocument((e) => {
                if (e.document === document) {
                    this.updateConnections();
                    void post();
                }
            }),
            webview.onDidReceiveMessage((message: WebviewMessage) => {
                // Not queued, so that completions do not wait for edits to be saved.
                if (
                    message.type === "listContexts" ||
                    message.type === "contextQueryData" ||
                    message.type === "runContextQuery"
                ) {
                    void this.answer(document, message).then((reply) => webview.postMessage(reply));
                    return;
                }
                queue = queue
                    .then(() =>
                        this.handle(
                            document,
                            message,
                            (index) => {
                                select = index;
                            },
                            post,
                        ),
                    )
                    .catch((err) => {
                        void vscode.window.showErrorMessage(
                            `TCF Launch Configurations: ${err instanceof Error ? err.message : String(err)}`,
                        );
                        void post();
                    });
            }),
        ];
        panel.onDidDispose(() => {
            subscriptions.forEach((s) => s.dispose());
            this.editors.delete(editor);
            this.updateConnections();
        });
    }

    private async handle(
        document: vscode.TextDocument,
        message: WebviewMessage,
        setSelect: (index: number) => void,
        post: () => Promise<void>,
    ): Promise<void> {
        switch (message.type) {
            case "ready":
                await post();
                return;
            case "openText":
                await vscode.commands.executeCommand("vscode.openWith", document.uri, "default");
                return;
            case "openSettings":
                await vscode.commands.executeCommand(OPEN_SETTINGS);
                return;
            case "setTargetAccess":
                await this.workspaceState.update(
                    TARGET_ACCESS_KEY,
                    withTargetAccess(this.allowedAgents(), message.address, message.allowed),
                );
                this.updateConnections();
                this.postAll();
                return;
            case "readContextsAgain": {
                const connection = this.connections.get(message.address);
                if (connection) {
                    void connection.readAgain();
                } else {
                    this.updateConnections();
                }
                return;
            }
            case "set":
            case "remove": {
                const text = checkedText(document, message.index, message.name);
                const value = message.type === "set" ? message.value : undefined;
                await applyAndSave(
                    document,
                    setValue(text, message.index, message.path, value, detectFormatting(text)),
                );
                return;
            }
            case "browse": {
                const config = readConfigurations(
                    checkedText(document, message.index, message.name),
                ).configurations?.find((c) => c.index === message.index);
                const picked = await pickPath(document, valueAtPath(config?.values, message.path), message.pick);
                if (picked !== undefined) {
                    const text = checkedText(document, message.index, message.name);
                    await applyAndSave(
                        document,
                        setValue(text, message.index, message.path, picked, detectFormatting(text)),
                    );
                }
                return;
            }
            case "start": {
                const text = checkedText(document, message.index, message.name);
                const config = readConfigurations(text).configurations?.find((c) => c.index === message.index);
                if (!config) {
                    return;
                }
                const agent = agentAddress(config.values);
                if (busyAgents().includes(agent)) {
                    void vscode.window.showInformationMessage(
                        `A Simics Target Debug session to ${agent} is already running. ` +
                            "Stop it before starting another one.",
                    );
                    return;
                }
                startDebugging(document, config);
                return;
            }
            case "add": {
                const text = document.getText();
                const added = addConfiguration(text, this.template, detectFormatting(text));
                setSelect(added.index);
                await applyAndSave(document, added.edits);
                return;
            }
            case "duplicate": {
                const text = checkedText(document, message.index, message.name);
                const copy = duplicateConfiguration(text, message.index, detectFormatting(text));
                setSelect(copy.index);
                await applyAndSave(document, copy.edits);
                return;
            }
            case "delete": {
                const answer = await vscode.window.showWarningMessage(
                    `Delete the launch configuration "${message.name}"?`,
                    { modal: true },
                    "Delete",
                );
                if (answer === "Delete") {
                    const text = checkedText(document, message.index, message.name);
                    await applyAndSave(document, removeConfiguration(text, message.index, detectFormatting(text)));
                }
                return;
            }
            case "deleteAll": {
                const shown = message.configurations;
                if (shown.length === 0) {
                    return;
                }
                const question =
                    shown.length === 1
                        ? `Delete the only TCF launch configuration "${shown[0].name}"?`
                        : `Delete all ${shown.length} TCF launch configurations?`;
                const answer = await vscode.window.showWarningMessage(
                    question,
                    { modal: true, detail: "Other configurations in launch.json are kept." },
                    "Delete All",
                );
                if (answer === "Delete All") {
                    shown.forEach((c) => checkedText(document, c.index, c.name));
                    const text = document.getText();
                    await applyAndSave(
                        document,
                        removeConfigurations(
                            text,
                            shown.map((c) => c.index),
                            detectFormatting(text),
                        ),
                    );
                }
                return;
            }
        }
    }
}

/** Returns the session to `agent`, if one runs. */
function agentSessionTo(agent: string): vscode.DebugSession | undefined {
    return [...tcfSessions].find((s) => agentAddress(s.configuration) === agent);
}

function sessionReader(session: vscode.DebugSession): ContextReader {
    return {
        list: () => listSymbolContexts(session),
        queryData: (parentQuery) => contextQueryData(session, parentQuery, "symbolGroups"),
        runQuery: (query) => runContextQuery(session, query),
    };
}

/** Loads `script`, a bundle in out/webview, with the form's stylesheet. */
function setWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, script: string, title: string): void {
    const webviewDir = vscode.Uri.joinPath(extensionUri, "out", "webview");
    webview.options = { enableScripts: true, localResourceRoots: [webviewDir] };
    const nonce = randomBytes(16).toString("base64");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, script));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, "launchSettings.css"));
    webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource}; font-src data:; script-src 'nonce-${nonce}';">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link href="${style}" rel="stylesheet">
    <title>${title}</title>
</head>
<body>
    <div id="app"></div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

/**
 * Starts a debug session with the configuration as written in launch.json.
 * Not awaited by the caller, edits must not wait for the agent to connect.
 */
function startDebugging(document: vscode.TextDocument, config: LaunchConfiguration): void {
    // Passed as an object, as starting by name takes the first one with the name.
    const debugConfig = {
        ...config.values,
        name: config.name,
    } as vscode.DebugConfiguration;
    const agent = agentAddress(config.values);
    startingAgents.push(agent);
    debuggingChanged.fire();
    Promise.resolve(vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(document.uri), debugConfig))
        .catch((err: unknown) => {
            void vscode.window.showErrorMessage(
                `Cannot start ${config.name}: ` + (err instanceof Error ? err.message : String(err)),
            );
        })
        .finally(() => {
            startingAgents.splice(startingAgents.indexOf(agent), 1);
            debuggingChanged.fire();
        });
}

/**
 * Lets the user pick a file or folder on the host the extension runs on (the
 * remote host in a remote window). Paths in the workspace folder are returned
 * as "${workspaceFolder}/...", so launch.json still works if the folder moves.
 */
async function pickPath(
    document: vscode.TextDocument,
    current: unknown,
    pick: "file" | "folder",
): Promise<string | undefined> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
    const uris = await vscode.window.showOpenDialog({
        canSelectFiles: pick === "file",
        canSelectFolders: pick === "folder",
        canSelectMany: false,
        defaultUri: await startUri(typeof current === "string" ? current : "", folder),
        openLabel: "Select",
    });
    if (!uris || uris.length === 0) {
        return undefined;
    }
    const picked = uris[0].fsPath;
    const relative = folder === undefined ? undefined : path.relative(folder, picked);
    if (relative === undefined || relative.startsWith("..") || path.isAbsolute(relative)) {
        return picked;
    }
    return relative === "" ? "${workspaceFolder}" : `\${workspaceFolder}/${relative.split(path.sep).join("/")}`;
}

/**
 * The current path if it is a folder, else its folder if that exists, else the workspace folder.
 * A file would make VS Code's simple file dialog behave like a save dialog.
 */
async function startUri(current: string, folder: string | undefined): Promise<vscode.Uri | undefined> {
    const resolved = current.trim() ? hostPath(current, folder) : undefined;
    for (const candidate of resolved === undefined ? [] : [resolved, path.dirname(resolved)]) {
        if (await isFolder(candidate)) {
            return vscode.Uri.file(candidate);
        }
    }
    return folder === undefined ? undefined : vscode.Uri.file(folder);
}

/** Values of "file-or-folder-path" fields that do not exist, in the format of StateMessage.missingPaths. */
async function missingPaths(
    configs: LaunchConfiguration[],
    fields: Field[],
    folder: string | undefined,
): Promise<string[]> {
    const checks: { key: string; value: unknown }[] = [];
    for (const config of configs) {
        for (const field of fields) {
            const path = fieldPath(field);
            const value = valueAtPath(config.values, path);
            if (field.browse === "fileOrFolder") {
                checks.push({ key: `${config.index}:${path.join("/")}`, value });
            }
            const columns = (field.columns ?? []).filter((c) => c.browse === "fileOrFolder");
            if (columns.length > 0 && Array.isArray(value)) {
                value.forEach((row: unknown, r) =>
                    columns.forEach((c) =>
                        checks.push({
                            key: `${config.index}:${field.key}/${r}/${c.key}`,
                            value: valueAtPath(row, [c.key]),
                        }),
                    ),
                );
            }
        }
    }
    const missing = await Promise.all(
        checks.map(async ({ key, value }) => {
            const resolved = typeof value === "string" && value.trim() !== "" ? hostPath(value, folder) : undefined;
            return resolved !== undefined && !(await exists(resolved)) ? [key] : [];
        }),
    );
    return missing.flat();
}

/** A path from launch.json on this host, undefined if it has variables other than ${workspaceFolder}. */
function hostPath(value: string, folder: string | undefined): string | undefined {
    const expanded = folder === undefined ? value : value.split("${workspaceFolder}").join(folder);
    if (expanded.includes("${")) {
        return undefined;
    }
    return folder !== undefined && !path.isAbsolute(expanded) ? path.join(folder, expanded) : expanded;
}

async function exists(file: string): Promise<boolean> {
    try {
        await vscode.workspace.fs.stat(vscode.Uri.file(file));
        return true;
    } catch {
        return false;
    }
}

async function isFolder(file: string): Promise<boolean> {
    try {
        return ((await vscode.workspace.fs.stat(vscode.Uri.file(file))).type & vscode.FileType.Directory) !== 0;
    } catch {
        return false;
    }
}

/** The document text, if it still has the configuration the form showed. */
function checkedText(document: vscode.TextDocument, index: number, name: string): string {
    const text = document.getText();
    const config = readConfigurations(text).configurations?.find((c) => c.index === index);
    if (config?.name !== name) {
        throw new Error("launch.json changed while you edited it, please try again.");
    }
    return text;
}

export async function applyAndSave(document: vscode.TextDocument, edits: Edit[]): Promise<void> {
    if (edits.length === 0) {
        return;
    }
    const edit = new vscode.WorkspaceEdit();
    for (const e of edits) {
        const range = new vscode.Range(document.positionAt(e.offset), document.positionAt(e.offset + e.length));
        edit.replace(document.uri, range, e.content);
    }
    if (!(await vscode.workspace.applyEdit(edit))) {
        throw new Error("VS Code did not accept the change to launch.json.");
    }
    if (!(await document.save())) {
        throw new Error("VS Code could not save launch.json.");
    }
}
