import * as vscode from "vscode";
import {
    ContextChoice,
    ContextScope,
    ScopeMenuItem,
    TargetContext,
    contextChoices,
    pickedValues,
    scopeMenuItems,
} from "./contextChoices";
import {
    type AgentAnswer,
    CONTEXT_QUERY_AGENT_DELAY_MS,
    CONTEXT_QUERY_CHECK_DELAY_MS,
    ContextQueryCompletion,
    ContextQueryData,
    ContextQueryResult,
    DEFAULT_QUERY_ATTRIBUTES,
    applyCompletion,
    checkContextQuery,
    contextQueryCompletionPoint,
    contextQueryCompletions,
    contextQueryProblems,
    describeContextQueryResult,
    formatContextQueryProblem,
} from "./contextQuery";

/**
 * The contexts of a session to pick from: the cores (contexts with state),
 * and with `includeContainers` all run control contexts.
 */
export function listContexts(session: vscode.DebugSession, includeContainers = false): Promise<TargetContext[]> {
    return session.customRequest(
        "getFunctionBreakpointContexts",
        includeContainers ? { includeContainers: true } : undefined,
    ) as Promise<TargetContext[]>;
}

/**
 * The contexts of a session that symbol files and path map rules can apply
 * to: those that are their own symbol group, such as cores and processes.
 */
export function listSymbolContexts(session: vscode.DebugSession): Promise<TargetContext[]> {
    return session.customRequest("getSymbolContexts") as Promise<TargetContext[]>;
}

/**
 * Returns what to complete a context query with in `session`, for a part
 * after `parentQuery`, with the contexts of `filter`, see
 * TargetContexts.queryData. Without a session, or if it fails, only the
 * attributes that most agents have are offered.
 */
export async function contextQueryData(
    session: vscode.DebugSession | undefined,
    parentQuery: string,
    filter?: "symbolGroups",
): Promise<ContextQueryData> {
    try {
        if (session) {
            return (await session.customRequest("getContextQueryData", { parentQuery, filter })) as ContextQueryData;
        }
    } catch {
        // Completions are only a help, the query can still be typed.
    }
    return { attributes: DEFAULT_QUERY_ATTRIBUTES, contexts: [] };
}

/**
 * Returns the contexts the agent of `session` selects with `query`, or why
 * it refuses the query; undefined without a session or if the agent cannot
 * tell.
 */
export async function runContextQuery(
    session: vscode.DebugSession | undefined,
    query: string,
): Promise<ContextQueryResult | undefined> {
    try {
        if (session) {
            return (await session.customRequest("runContextQuery", { query })) as ContextQueryResult;
        }
    } catch {
        // The query is still checked without the agent.
    }
    return undefined;
}

export interface PickContextsOptions {
    title: string;
    /** The contexts to offer. Checked entries that are not among them are kept as extra items. */
    contexts: readonly TargetContext[];
    /** The scope to start with. */
    scope: ContextScope;
    /** A context to offer first, such as the one selected in the Call Stack view. */
    selectedId?: string;
    /** The placeholder of the checklist. */
    placeholder?: string;
    /** Offer typed text as a context ID or name to check, for contexts that are not listed. */
    allowTyped?: boolean;
    /** Typed text is a context ID only, not a name. */
    idsOnly?: boolean;
    /** The session whose contexts and query attributes complete a context query. */
    session?: vscode.DebugSession;
    /** Complete a context query with the contexts offered to check ("symbolGroups"), else with all. */
    queryFilter?: "symbolGroups";
    /** The contexts are those of a symbol file, so a query tells which of them get it. */
    symbolFile?: boolean;
}

/** The scope picked, Back, or undefined when cancelled. */
type Step<T> = { scope: ContextScope } | { back: T } | undefined;

/**
 * Lets the user choose the contexts something applies to: first all
 * contexts, the selected call-stack context or the current scope, or the
 * steps to check contexts or enter a TCF context query. Those steps have a
 * Back button to the first one. Returns undefined if cancelled.
 */
export async function pickContexts(options: PickContextsOptions): Promise<ContextScope | undefined> {
    let checked = "contexts" in options.scope ? options.scope.contexts : [];
    let query = "contextQuery" in options.scope ? options.scope.contextQuery : "";
    for (;;) {
        const action = await chooseScope(options);
        if (action === undefined || "scope" in action) {
            return action?.scope;
        }
        if (action.step === "pick") {
            const step = await check(options, checked);
            if (step === undefined || "scope" in step) {
                return step?.scope;
            }
            checked = step.back;
        } else {
            const step = await enterQuery(options, query);
            if (step === undefined || "scope" in step) {
                return step?.scope;
            }
            query = step.back;
        }
    }
}

type MenuItem = vscode.QuickPickItem & { action: ScopeMenuItem["action"] };

function chooseScope(options: PickContextsOptions): Promise<MenuItem["action"] | undefined> {
    return new Promise((resolve) => {
        const picker = vscode.window.createQuickPick<MenuItem>();
        picker.title = options.title;
        picker.placeholder = "Choose the contexts it applies to";
        picker.ignoreFocusOut = true;
        picker.matchOnDescription = true;
        const menu = scopeMenuItems(options.scope, options.contexts, options.selectedId);
        const items: MenuItem[] = menu.map(({ label, description, action }) => ({ label, description, action }));
        picker.items = items;
        const active = items[menu.findIndex((item) => item.active)];
        if (active) {
            picker.activeItems = [active];
        }
        let finished = false;

        function finish(action: MenuItem["action"] | undefined): void {
            if (finished) {
                return;
            }
            finished = true;
            picker.hide();
            picker.dispose();
            resolve(action);
        }

        picker.onDidAccept(() => {
            const item = picker.activeItems[0];
            if (item) {
                finish(item.action);
            }
        });
        picker.onDidHide(() => finish(undefined));
        picker.show();
    });
}

type Item = ContextChoice & vscode.QuickPickItem;

function check(options: PickContextsOptions, initial: readonly string[]): Promise<Step<string[]>> {
    return new Promise((resolve) => {
        const picker = vscode.window.createQuickPick<Item>();
        picker.title = options.title;
        picker.placeholder = options.placeholder ?? "Check one or more contexts";
        picker.canSelectMany = true;
        picker.ignoreFocusOut = true;
        picker.matchOnDescription = true;
        picker.matchOnDetail = true;
        picker.buttons = [vscode.QuickInputButtons.Back];
        let finished = false;

        function finish(step: Step<string[]>): void {
            if (finished) {
                return;
            }
            finished = true;
            picker.hide();
            picker.dispose();
            resolve(step);
        }

        /** The typed text, if it is offered as an item because it matches no listed item. */
        let typedItem: Item | undefined;
        /** True if Enter takes the typed text too, as it filters out all listed items. */
        let typedOnly = false;

        function update(checked: readonly string[]): void {
            const items: Item[] = contextChoices(options.contexts, checked, options.selectedId);
            const typed = picker.value.trim();
            typedItem = undefined;
            if (
                options.allowTyped &&
                typed &&
                !items.some((item) => item.value === typed || item.label === typed || item.detail === typed)
            ) {
                const lower = typed.toLowerCase();
                typedOnly = !items.some((item) =>
                    [item.label, item.description, item.detail].some((text) => text?.toLowerCase().includes(lower)),
                );
                typedItem = {
                    label: typed,
                    description: `${typedOnly ? "Press Enter or check" : "Check"} to use this context ${
                        options.idsOnly ? "ID" : "ID or name"
                    }`,
                    value: typed,
                    picked: false,
                    alwaysShow: true,
                };
                items.unshift(typedItem);
            }
            picker.items = items;
            picker.selectedItems = items.filter((item) => item.picked);
        }

        if (options.allowTyped) {
            picker.onDidChangeValue(() => update(pickedValues(picker.selectedItems)));
        }
        picker.onDidTriggerButton(() => finish({ back: pickedValues(picker.selectedItems) }));
        picker.onDidAccept(() => {
            const picked = pickedValues(picker.selectedItems);
            if (typedItem && typedOnly && !picked.includes(typedItem.value)) {
                picked.push(typedItem.value);
            }
            finish({ scope: { contexts: picked } });
        });
        picker.onDidHide(() => finish(undefined));
        update(initial);
        picker.show();
    });
}

type QueryItem = vscode.QuickPickItem & {
    /** Accepting the item uses the typed query. */
    use?: true;
    /** Accepting the item puts it in the query, at `start` to `end`. */
    completion?: ContextQueryCompletion & { start: number; end: number };
};

/**
 * Asks for a context query. The first item uses the typed query, or shows
 * its first problem; with a session it also tells what the agent selects
 * with the query. The items below it complete the name or value being
 * typed, from the session's contexts and the attributes its agent compares.
 */
function enterQuery(options: PickContextsOptions, initial: string): Promise<Step<string>> {
    return new Promise((resolve) => {
        const picker = vscode.window.createQuickPick<QueryItem>();
        picker.title = options.title;
        picker.placeholder = "TCF context query, for example **/HasState=true";
        picker.value = initial;
        picker.ignoreFocusOut = true;
        picker.buttons = [vscode.QuickInputButtons.Back];
        let finished = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let agentTimer: ReturnType<typeof setTimeout> | undefined;
        let problemsShown = false;
        let emptyShown = false;
        let completions: QueryItem[] = [];
        let agent: AgentAnswer | undefined;
        /** Increased for each change of the text, so that completions for older text are dropped. */
        let generation = 0;
        const cache = new Map<string, Promise<ContextQueryData>>();
        const data = (parentQuery: string) => {
            let result = cache.get(parentQuery);
            if (!result) {
                result = contextQueryData(options.session, parentQuery, options.queryFilter);
                cache.set(parentQuery, result);
            }
            return result;
        };

        function finish(step: Step<string>): void {
            if (finished) {
                return;
            }
            finished = true;
            clearTimeout(timer);
            clearTimeout(agentTimer);
            picker.hide();
            picker.dispose();
            resolve(step);
        }

        function showItems(): void {
            const query = picker.value;
            const problems = problemsShown ? contextQueryProblems(query, agent) : [];
            let first: QueryItem | undefined;
            if (problems.length > 0) {
                const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
                first = { label: `$(error) ${formatContextQueryProblem(query, problems[0])}${more}` };
            } else if (query.trim()) {
                const result = agent?.query === query.trim() && !agent.result.error ? agent.result : undefined;
                first = {
                    label: query.trim(),
                    description: "Use this query",
                    ...(result && { detail: describeContextQueryResult(result, options.symbolFile) }),
                    use: true,
                };
            } else if (emptyShown) {
                first = { label: "$(error) Enter a context query" };
            }
            picker.items = [...(first ? [{ ...first, alwaysShow: true }] : []), ...completions];
        }

        /** Asks the agent what the typed query selects once the user stops typing. */
        function askAgent(): void {
            clearTimeout(agentTimer);
            const query = picker.value.trim();
            if (!options.session || !query || checkContextQuery(query).length > 0) {
                return;
            }
            agentTimer = setTimeout(() => {
                void runContextQuery(options.session, query).then((result) => {
                    if (!finished && picker.value.trim() === query) {
                        agent = result && { query, result };
                        showItems();
                    }
                });
            }, CONTEXT_QUERY_AGENT_DELAY_MS);
        }

        async function complete(): Promise<void> {
            const current = ++generation;
            const text = picker.value;
            const point = contextQueryCompletionPoint(text, text.length);
            const found = point ? contextQueryCompletions(point, await data(point.parentQuery)) : [];
            if (current !== generation || finished || !point) {
                return;
            }
            completions = found.map((c) => ({
                label: c.label,
                description: c.detail,
                alwaysShow: true,
                completion: { ...c, start: point.start, end: point.end },
            }));
            showItems();
        }

        // Problems wait until the user stops typing, but once shown they follow the text.
        function changed(): void {
            clearTimeout(timer);
            emptyShown = false;
            completions = [];
            if (!problemsShown || contextQueryProblems(picker.value, agent).length === 0) {
                problemsShown = false;
                timer = setTimeout(() => {
                    problemsShown = true;
                    showItems();
                }, CONTEXT_QUERY_CHECK_DELAY_MS);
            }
            showItems();
            askAgent();
            void complete();
        }

        picker.onDidChangeValue(changed);
        picker.onDidTriggerButton(() => finish({ back: picker.value.trim() }));
        picker.onDidAccept(() => {
            const item = picker.activeItems[0];
            const text = picker.value;
            if (item?.completion) {
                picker.value = applyCompletion(text, item.completion).text;
                changed();
                return;
            }
            if (item && !item.use) {
                return;
            }
            const query = text.trim();
            if (!query) {
                emptyShown = true;
            } else if (contextQueryProblems(query, agent).length === 0) {
                finish({ scope: { contextQuery: query } });
                return;
            }
            clearTimeout(timer);
            problemsShown = true;
            showItems();
        });
        picker.onDidHide(() => finish(undefined));
        problemsShown = checkContextQuery(initial).length > 0;
        showItems();
        askAgent();
        void complete();
        picker.show();
    });
}
