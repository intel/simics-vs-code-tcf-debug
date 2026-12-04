import * as React from "react";
import type { JsonPath } from "@/launchSettings/protocol";
import { type ContextScope, parseContextList } from "@/contextChoices";
import {
    CONTEXT_QUERY_AGENT_DELAY_MS,
    CONTEXT_QUERY_CHECK_DELAY_MS,
    type ContextQueryCompletion,
    type ContextQueryData,
    type ContextQueryProblem,
    type ContextQueryResult,
    checkContextQuery,
    contextQueryCompletionPoint,
    contextQueryCompletions,
    contextQueryResultIsEmpty,
    describeContextQueryResult,
} from "@/contextQuery";
import {
    type Field,
    type FieldKind,
    fieldPath,
    parseInput,
    readContextScope,
    withContextScope,
} from "@/launchSettings/schema";

/*
 * The inputs of the launch configurations form, laid out like the Settings
 * editor. They show values and report changes through an Editor, they keep
 * no data except what the user is typing.
 */

export interface Editor {
    set(path: JsonPath, value: unknown): void;
    remove(path: JsonPath): void;
    browse(path: JsonPath, pick: "file" | "folder"): void;
    /** True if the path at `path` does not exist on the extension's host. */
    isMissing(path: JsonPath): boolean;
    /** Opens launch.json as text, for values the form cannot edit. */
    openText(): void;
    /** Picks the contexts of the list item at `path` from the running session. */
    pickContexts(path: JsonPath): void;
    /** True if a session runs to the configuration's agent, so that pickContexts can list its contexts. */
    canPickContexts: boolean;
    /** What to complete a context query with, for a part after `parentQuery`. */
    contextQueryData(parentQuery: string): Promise<ContextQueryData>;
    /** What the agent selects with a context query, set while a session runs to the configuration's agent. */
    runContextQuery?(query: string): Promise<ContextQueryResult | undefined>;
}

/** The data-focus key of a control to focus when the next state is shown. */
let pendingFocus: string | undefined;

/** Focuses the control with data-focus `key` when it is shown, for example in a row not added yet. */
export function focusLater(key: string): void {
    pendingFocus = key;
}

/** Focuses the control asked for with focusLater, if it is shown now. */
export function applyFocusLater(): void {
    const key = pendingFocus;
    pendingFocus = undefined;
    if (key) {
        document.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus();
    }
}

function focusKey(path: JsonPath): string {
    return `field:${path.join("/")}`;
}

/** A toolbar button showing only a codicon, like in VS Code view title bars. */
export function IconButton(props: {
    icon: string;
    label: string;
    onClick(): void;
    /** The tooltip, if not the label. */
    title?: string;
    disabled?: boolean;
    className?: string;
}) {
    return (
        <button
            className={props.className ? `icon toolbar ${props.className}` : "icon toolbar"}
            title={props.title ?? props.label}
            aria-label={props.label}
            disabled={props.disabled}
            onClick={props.onClick}
        >
            <span className={`codicon codicon-${props.icon}`} aria-hidden="true" />
        </button>
    );
}

/** One attribute, laid out like an entry in the Settings editor. */
export function Setting(props: {
    field: Field;
    value: unknown;
    edit: Editor;
    canReset?: boolean;
    children: React.ReactNode;
}) {
    const { field } = props;
    const modified = props.value !== undefined;
    return (
        <div className={modified ? "setting modified" : "setting"}>
            <div className="setting-title">
                <span className="label">{field.label}</span>
                <span className="key">{field.key}</span>
                {modified && props.canReset !== false && (
                    <button
                        className="link"
                        title="Remove the attribute, so its default is used"
                        onClick={() => props.edit.remove(fieldPath(field))}
                    >
                        Reset
                    </button>
                )}
            </div>
            {field.kind !== "boolean" && field.description && <div className="description">{field.description}</div>}
            {props.children}
        </div>
    );
}

export function Control({ field, value, edit }: { field: Field; value: unknown; edit: Editor }) {
    const path = fieldPath(field);
    switch (field.kind) {
        case "string":
        case "number":
        case "integer":
        case "stringOrInteger":
            return <TextInput field={field} value={value} path={path} edit={edit} />;
        case "enum":
            return <EnumInput field={field} value={value} path={path} edit={edit} />;
        case "boolean":
            return <Checkbox field={field} value={value} path={path} edit={edit} />;
        case "objectList":
            return value === undefined || Array.isArray(value) ? (
                <ObjectList field={field} value={value} edit={edit} />
            ) : (
                <Unsupported value={value} edit={edit} />
            );
        default:
            return <Unsupported value={value} edit={edit} />;
    }
}

interface InputProps {
    field: Field;
    value: unknown;
    path: JsonPath;
    edit: Editor;
}

/**
 * A text box that writes its value when it loses focus or Enter is pressed.
 * Empty text removes the attribute, unless `emptyError` says it may not be
 * empty.
 */
export function TextInput({ field, value, path, edit, emptyError }: InputProps & { emptyError?: string }) {
    const shown = value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    const [text, setText] = React.useState(shown);
    /** Why the typed text was not written. */
    const [error, setError] = React.useState<string>();
    const input = React.useRef<HTMLInputElement>(null);
    /** The text written last, so leaving the box after Enter does not write it again. */
    const written = React.useRef<string>(undefined);
    // A new saved value replaces the text, unless it is being typed or was refused.
    React.useEffect(() => {
        written.current = undefined;
        if (error === undefined && document.activeElement !== input.current) {
            setText(shown);
        }
    }, [shown]);

    const write = (t: string) => {
        written.current = t;
        const parsed = parseInput(field.kind as FieldKind, t);
        if ("error" in parsed) {
            setError(parsed.error);
        } else if ("remove" in parsed) {
            setError(emptyError);
            if (emptyError) {
                return;
            }
            if (field.required) {
                edit.set(path, "");
            } else if (value !== undefined) {
                edit.remove(path);
            }
        } else {
            setError(undefined);
            if (parsed.value !== value) {
                edit.set(path, parsed.value);
            }
        }
    };

    // Native dialogs on Linux and Windows cannot offer files and folders at once, hence two buttons.
    const buttons =
        field.browse === "file" ? (
            <IconButton icon="file" label="Browse..." onClick={() => edit.browse(path, "file")} />
        ) : field.browse === "fileOrFolder" ? (
            <>
                <IconButton icon="file" label="Browse for a File..." onClick={() => edit.browse(path, "file")} />
                <IconButton
                    icon="folder-opened"
                    label="Browse for a Folder..."
                    onClick={() => edit.browse(path, "folder")}
                />
            </>
        ) : undefined;
    // Problems with the saved value, unlike `error` which is about the text typed.
    const problem =
        error !== undefined
            ? undefined
            : field.required && (value === undefined || value === "")
              ? "Required"
              : edit.isMissing(path)
                ? "Not found on this host"
                : undefined;

    const box = (
        <input
            ref={input}
            type="text"
            className={error === undefined ? undefined : "invalid"}
            value={text}
            placeholder={field.default === undefined ? "" : String(field.default)}
            spellCheck={false}
            aria-label={field.label}
            data-focus={focusKey(path)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    write(text);
                }
            }}
            onBlur={() => {
                if (text === shown) {
                    setError(undefined);
                } else if (text !== written.current) {
                    write(text);
                }
            }}
        />
    );
    return (
        <div className={problem ? "input problem" : "input"}>
            {buttons ? (
                <div className="input-row">
                    {box}
                    {buttons}
                </div>
            ) : (
                box
            )}
            <div className="validation" hidden={error === undefined}>
                {error}
            </div>
            {problem && <div className="validation problem-text">{problem}</div>}
        </div>
    );
}

function EnumInput({ field, value, path, edit }: InputProps) {
    return (
        <select
            aria-label={field.label}
            data-focus={focusKey(path)}
            value={value === undefined ? "" : String(value)}
            onChange={(e) => (e.target.value === "" ? edit.remove(path) : edit.set(path, e.target.value))}
        >
            <option value="">
                {field.default === undefined ? "(not set)" : `(default: ${String(field.default)})`}
            </option>
            {(field.values ?? []).map((v, i) => (
                <option key={v} value={v}>
                    {field.valueLabels?.[i] ?? v}
                </option>
            ))}
        </select>
    );
}

function Checkbox({ field, value, path, edit }: InputProps) {
    return (
        <label className="checkbox">
            <input
                type="checkbox"
                checked={typeof value === "boolean" ? value : field.default === true}
                aria-label={field.label}
                data-focus={focusKey(path)}
                onChange={(e) => edit.set(path, e.target.checked)}
            />
            <span>{field.description ?? field.label}</span>
        </label>
    );
}

/** A table with one row per list item and one column per item property. */
function ObjectList({ field, value, edit }: { field: Field; value: unknown[] | undefined; edit: Editor }) {
    const rows = value ?? [];
    const columns = field.columns ?? [];
    const newRow = Object.fromEntries(columns.filter((c) => c.required).map((c) => [c.key, ""]));
    // Focus the new row, so its empty cells are not marked before the user had a chance to fill them.
    const addItem = () => {
        if (columns.length > 0) {
            focusLater(focusKey([field.key, rows.length, columns[0].key]));
        }
        edit.set([field.key, -1], newRow);
    };
    const removeButton = (r: number) => (
        <button
            className="icon"
            title="Remove item"
            aria-label={`Remove item ${r + 1}`}
            onClick={() => edit.remove([field.key, r])}
        >
            {"\u2715"}
        </button>
    );
    return (
        <div className="object-list">
            {rows.length > 0 ? (
                <table>
                    <thead>
                        <tr>
                            {columns.map((c) => (
                                <th key={c.key} title={c.description ?? ""}>
                                    {c.required ? `${c.label} *` : c.label}
                                </th>
                            ))}
                            <th />
                        </tr>
                    </thead>
                    {rows.map((row, r) => (
                        <ObjectItem
                            key={r}
                            field={field}
                            columns={columns}
                            row={row}
                            index={r}
                            edit={edit}
                            removeButton={removeButton(r)}
                        />
                    ))}
                </table>
            ) : (
                <p className="empty">No items.</p>
            )}
            <IconButton icon="add" label="Add item" onClick={addItem} />
        </div>
    );
}

/**
 * The rows of a list item: one with a cell per property, and below it the
 * text box of the contexts or context query, as wide as the cells from the
 * contexts column to the last property.
 */
function ObjectItem({
    field,
    columns,
    row,
    index,
    edit,
    removeButton,
}: {
    field: Field;
    columns: Field[];
    row: unknown;
    index: number;
    edit: Editor;
    removeButton: React.ReactNode;
}) {
    /** The contexts choice made while nothing is saved for it yet, such as Contexts before any is typed. */
    const [chosenScope, setChosenScope] = React.useState<ScopeMode>("all");
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
        return (
            <tbody>
                <tr>
                    <td colSpan={columns.length}>
                        <Unsupported value={row} edit={edit} />
                    </td>
                    <td>{removeButton}</td>
                </tr>
            </tbody>
        );
    }
    const item = row as Record<string, unknown>;
    const scopeColumn = columns.findIndex((c) => c.kind === "contextScope");
    const scope =
        scopeColumn < 0 ? undefined : contextScopeControls(item, [field.key, index], edit, chosenScope, setChosenScope);
    return (
        <tbody>
            <tr>
                {columns.map((c) => (
                    <td key={c.key}>
                        {c.kind === "contextScope" ? (
                            scope?.choice
                        ) : (
                            <Cell field={c} value={item[c.key]} path={[field.key, index, c.key]} edit={edit} />
                        )}
                    </td>
                ))}
                <td>{removeButton}</td>
            </tr>
            {scope?.text && (
                <tr>
                    {scopeColumn > 0 && <td colSpan={scopeColumn} />}
                    <td className="context-scope-text" colSpan={columns.length - scopeColumn}>
                        {scope.text}
                    </td>
                    <td />
                </tr>
            )}
        </tbody>
    );
}

function Cell(props: InputProps) {
    switch (props.field.kind) {
        case "boolean":
            return <Checkbox {...props} field={{ ...props.field, description: "" }} />;
        case "enum":
            return <EnumInput {...props} />;
        default:
            return <TextInput {...props} />;
    }
}

type ScopeMode = "all" | "contexts" | "query";

const CONTEXTS_INPUT: Field = {
    key: "contexts",
    label: "Contexts",
    kind: "string",
    default: "Separated by commas",
};

/**
 * The controls of the contexts of a list item: the choice of all, listed IDs
 * or names, or a context query, and the text box of the latter two. `chosen`
 * is the choice made while nothing is saved for it yet. Each change writes
 * the whole item, so that the attributes of the other choices are removed at
 * the same time.
 */
function contextScopeControls(
    item: Record<string, unknown>,
    path: JsonPath,
    edit: Editor,
    chosen: ScopeMode,
    setChosen: (mode: ScopeMode) => void,
): { choice: React.ReactNode; text?: React.ReactNode } {
    const scope = readContextScope(item);
    const saved: ScopeMode = "contextQuery" in scope ? "query" : scope.contexts.length > 0 ? "contexts" : "all";
    const mode = saved === "all" ? chosen : saved;
    const write = (next: ContextScope) => edit.set(path, withContextScope(item, next));
    const textEditor = (toScope: (text: string) => ContextScope): Editor => ({
        ...edit,
        set: (_path, value) => write(toScope(String(value))),
        remove: () => write({ contexts: [] }),
        isMissing: () => false,
    });
    const choice = (
        <div className="input-row context-scope">
            <select
                aria-label="Contexts"
                value={mode}
                onChange={(e) => {
                    setChosen(e.target.value as ScopeMode);
                    if (saved !== "all") {
                        write({ contexts: [] });
                    }
                }}
            >
                <option value="all">All contexts</option>
                <option value="contexts">Contexts</option>
                <option value="query">Context query</option>
            </select>
            <IconButton
                icon="checklist"
                label="Pick Contexts..."
                title={
                    edit.canPickContexts
                        ? "Pick from the contexts of the running session"
                        : "Start a session to this agent to pick from its contexts"
                }
                disabled={!edit.canPickContexts}
                onClick={() => edit.pickContexts(path)}
            />
        </div>
    );
    if (mode === "contexts") {
        const text = (
            <TextInput
                field={CONTEXTS_INPUT}
                value={"contexts" in scope && scope.contexts.length > 0 ? scope.contexts.join(", ") : undefined}
                path={[...path, "contexts"]}
                edit={textEditor((text) => ({ contexts: parseContextList(text) }))}
            />
        );
        return { choice, text };
    }
    if (mode === "query") {
        const text = (
            <ContextQueryInput
                value={"contextQuery" in scope ? scope.contextQuery : undefined}
                path={[...path, "contextQuery"]}
                write={(text) => write(text.trim() ? { contextQuery: text.trim() } : { contexts: [] })}
                data={edit.contextQueryData}
                run={edit.runContextQuery}
                symbolFile={path[0] === "symbolFiles"}
            />
        );
        return { choice, text };
    }
    return { choice };
}

/** The text of `text`, with the parts that have problems marked for the mirror of the query box. */
function markProblems(text: string, problems: readonly ContextQueryProblem[]): React.ReactNode[] {
    const nodes: React.ReactNode[] = [];
    let at = 0;
    for (const p of problems) {
        if (p.start < at) {
            continue;
        }
        nodes.push(text.slice(at, p.start));
        nodes.push(
            <span key={p.start} className="query-problem" data-problem={p.message}>
                {text.slice(p.start, p.end)}
            </span>,
        );
        at = p.end;
    }
    nodes.push(text.slice(at));
    return nodes;
}

/** The most suggestions shown below a context query. */
const MAX_SUGGESTIONS = 200;

/** The most contexts listed below a context query. */
const MAX_MATCHES = 200;

/**
 * What the agent selects with a context query, folded down below the query
 * box. For a symbol file, the contexts that get it come first and are marked.
 */
function QueryMatches({ result, symbolFile }: { result: ContextQueryResult; symbolFile: boolean }) {
    const summary = describeContextQueryResult(result, symbolFile);
    const className = `query-matches${contextQueryResultIsEmpty(result, symbolFile) ? " note" : ""}`;
    if (result.matches.length === 0) {
        return <div className={className}>{summary}</div>;
    }
    const matches = symbolFile
        ? [...result.matches].sort((a, b) => Number(b.ownMemoryMap === true) - Number(a.ownMemoryMap === true))
        : result.matches;
    const more = matches.length - MAX_MATCHES;
    return (
        <details className={className}>
            <summary>{summary}</summary>
            <ul>
                {matches.slice(0, MAX_MATCHES).map((m) => (
                    <li key={m.id}>
                        <span className="suggest-label">{m.id}</span>
                        {m.name !== undefined && m.name !== m.id && <span className="suggest-detail">{m.name}</span>}
                        {symbolFile && m.ownMemoryMap && <span className="match-mark">gets the symbol file</span>}
                    </li>
                ))}
            </ul>
            {more > 0 && <div className="match-more">and {more} more</div>}
        </details>
    );
}

/** Suggestions shown below a context query, which replace its text from `start` to `end`. */
interface Suggestions {
    start: number;
    end: number;
    items: ContextQueryCompletion[];
    active: number;
}

/**
 * The text box of a context query, written when it loses focus or Enter is
 * pressed. Problems show once the user stops typing for a while or tries to
 * write the query, and then follow the text until it is right: the wrong
 * parts are underlined, with the problem on hover and below the box. A query
 * with problems is not written. While typing, or on Ctrl+Space, a list
 * below the box suggests names and values from `data`. With `run`, the
 * agent checks the query too, and the contexts it selects fold down below
 * the box.
 */
function ContextQueryInput({
    value,
    path,
    write,
    data,
    run,
    symbolFile,
}: {
    value: string | undefined;
    path: JsonPath;
    write(text: string): void;
    data(parentQuery: string): Promise<ContextQueryData>;
    run?(query: string): Promise<ContextQueryResult | undefined>;
    symbolFile: boolean;
}) {
    const shown = value ?? "";
    const [text, setText] = React.useState(shown);
    const [revealed, setRevealed] = React.useState(() => checkContextQuery(shown).length > 0);
    const [hover, setHover] = React.useState<{ message: string; left: number }>();
    const [suggest, setSuggest] = React.useState<Suggestions>();
    const input = React.useRef<HTMLInputElement>(null);
    const mirror = React.useRef<HTMLDivElement>(null);
    const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
    /** The text written last, so leaving the box after Enter does not write it again. */
    const written = React.useRef<string>(undefined);
    /** Where to put the cursor once a picked suggestion is shown. */
    const pendingCursor = React.useRef<number>(undefined);
    /** Increased for each change of the suggestions, so that data arriving for older text is dropped. */
    const suggestGeneration = React.useRef(0);
    const queryData = React.useRef(new Map<string, Promise<ContextQueryData>>());
    const problemsId = React.useId();
    const suggestId = React.useId();
    const [agent, setAgent] = React.useState<{ query: string; result: ContextQueryResult }>();
    const query = text.trim();
    const result = agent?.query === query ? agent.result : undefined;
    const problems = React.useMemo(() => {
        const found = checkContextQuery(text);
        if (found.length > 0 || result?.error === undefined) {
            return found;
        }
        const start = text.length - text.trimStart().length;
        return [{ start, end: start + query.length, message: `The agent refuses the query: ${result.error}` }];
    }, [text, result]);
    const visible = revealed ? problems : [];

    // The agent checks the query once the user stops typing, if it passes the checks here.
    const canRun = run !== undefined;
    React.useEffect(() => {
        if (!run || !query || checkContextQuery(query).length > 0) {
            return;
        }
        let current = true;
        const t = setTimeout(() => {
            void run(query).then((found) => {
                if (current) {
                    setAgent(found && { query, result: found });
                }
            });
        }, CONTEXT_QUERY_AGENT_DELAY_MS);
        return () => {
            current = false;
            clearTimeout(t);
        };
    }, [query, canRun]);

    // A new saved value replaces the text, unless it is being typed or was refused.
    React.useEffect(() => {
        written.current = undefined;
        if (document.activeElement !== input.current && problems.length === 0) {
            setText(shown);
            setRevealed(checkContextQuery(shown).length > 0);
        }
    }, [shown]);
    React.useEffect(() => () => clearTimeout(timer.current), []);
    const syncScroll = () => {
        if (mirror.current && input.current) {
            mirror.current.scrollLeft = input.current.scrollLeft;
        }
    };
    React.useLayoutEffect(() => {
        if (pendingCursor.current !== undefined) {
            input.current?.setSelectionRange(pendingCursor.current, pendingCursor.current);
            pendingCursor.current = undefined;
        }
        syncScroll();
    });
    React.useLayoutEffect(() => {
        if (suggest) {
            document.getElementById(`${suggestId}-${suggest.active}`)?.scrollIntoView({ block: "nearest" });
        }
    }, [suggest?.active, suggest?.items]);

    const change = (next: string) => {
        setText(next);
        clearTimeout(timer.current);
        if (revealed && checkContextQuery(next).length > 0) {
            return;
        }
        setRevealed(false);
        timer.current = setTimeout(() => setRevealed(true), CONTEXT_QUERY_CHECK_DELAY_MS);
    };
    const closeSuggestions = () => {
        suggestGeneration.current++;
        setSuggest(undefined);
    };
    const openSuggestions = (query: string, cursor: number) => {
        const current = ++suggestGeneration.current;
        const point = contextQueryCompletionPoint(query, cursor);
        if (!point) {
            setSuggest(undefined);
            return;
        }
        let found = queryData.current.get(point.parentQuery);
        if (!found) {
            found = data(point.parentQuery);
            queryData.current.set(point.parentQuery, found);
        }
        void found.then((d) => {
            if (current === suggestGeneration.current) {
                const items = contextQueryCompletions(point, d).slice(0, MAX_SUGGESTIONS);
                setSuggest(items.length > 0 ? { start: point.start, end: point.end, items, active: 0 } : undefined);
            }
        });
    };
    const pick = (item: ContextQueryCompletion) => {
        if (!suggest) {
            return;
        }
        const next = text.slice(0, suggest.start) + item.text + text.slice(suggest.end);
        const cursor = suggest.start + item.text.length;
        pendingCursor.current = cursor;
        change(next);
        if (item.continues) {
            openSuggestions(next, cursor);
        } else {
            closeSuggestions();
        }
    };
    const suggestKey = (e: React.KeyboardEvent): boolean => {
        if (!suggest) {
            return false;
        }
        const count = suggest.items.length;
        switch (e.key) {
            case "ArrowDown":
            case "ArrowUp":
                setSuggest({ ...suggest, active: (suggest.active + (e.key === "ArrowDown" ? 1 : count - 1)) % count });
                break;
            case "Enter":
            case "Tab":
                pick(suggest.items[suggest.active]);
                break;
            case "Escape":
                e.stopPropagation();
                closeSuggestions();
                break;
            case "ArrowLeft":
            case "ArrowRight":
            case "Home":
            case "End":
                closeSuggestions();
                return true;
            default:
                return false;
        }
        e.preventDefault();
        return true;
    };

    const save = () => {
        clearTimeout(timer.current);
        if (problems.length > 0) {
            setRevealed(true);
        } else if (text.trim() !== shown && text !== written.current) {
            written.current = text;
            write(text);
        }
    };
    const showHover = (e: React.MouseEvent) => {
        const box = e.currentTarget.getBoundingClientRect();
        for (const span of mirror.current?.querySelectorAll<HTMLElement>("[data-problem]") ?? []) {
            const r = span.getBoundingClientRect();
            if (e.clientX >= Math.max(r.left, box.left) && e.clientX < Math.min(r.right, box.right)) {
                setHover({ message: span.dataset.problem ?? "", left: Math.max(r.left, box.left) - box.left });
                return;
            }
        }
        setHover(undefined);
    };

    return (
        <div className="input">
            <div className="query-input">
                <input
                    ref={input}
                    type="text"
                    className={visible.length > 0 ? "invalid" : undefined}
                    value={text}
                    spellCheck={false}
                    role="combobox"
                    aria-label="Context Query"
                    aria-autocomplete="list"
                    aria-expanded={suggest !== undefined}
                    aria-controls={suggest ? suggestId : undefined}
                    aria-activedescendant={suggest ? `${suggestId}-${suggest.active}` : undefined}
                    aria-invalid={visible.length > 0}
                    aria-describedby={visible.length > 0 ? problemsId : undefined}
                    data-focus={focusKey(path)}
                    onChange={(e) => {
                        change(e.target.value);
                        openSuggestions(e.target.value, e.target.selectionStart ?? e.target.value.length);
                    }}
                    onKeyDown={(e) => {
                        if (suggestKey(e)) {
                            return;
                        }
                        if (e.key === " " && e.ctrlKey) {
                            e.preventDefault();
                            openSuggestions(text, e.currentTarget.selectionStart ?? text.length);
                        } else if (e.key === "Enter") {
                            save();
                        }
                    }}
                    onFocus={() => queryData.current.clear()}
                    onBlur={() => {
                        closeSuggestions();
                        save();
                    }}
                    onMouseDown={closeSuggestions}
                    onScroll={syncScroll}
                    onSelect={syncScroll}
                    onMouseMove={visible.length > 0 ? showHover : undefined}
                    onMouseLeave={() => setHover(undefined)}
                />
                <div ref={mirror} className="query-mirror" aria-hidden="true">
                    {markProblems(text, visible)}
                </div>
                {hover && visible.length > 0 && !suggest && (
                    <div className="query-hover" role="tooltip" style={{ left: hover.left }}>
                        {hover.message}
                    </div>
                )}
                {suggest && (
                    <ul id={suggestId} className="query-suggest" role="listbox" aria-label="Suggestions">
                        {suggest.items.map((item, i) => (
                            <li
                                key={i}
                                id={`${suggestId}-${i}`}
                                role="option"
                                aria-selected={i === suggest.active}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => pick(item)}
                            >
                                <span className="suggest-label">{item.label}</span>
                                {item.detail && <span className="suggest-detail">{item.detail}</span>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <div id={problemsId} className="validation" hidden={visible.length === 0}>
                {visible.map((p) => (
                    <div key={p.start}>
                        &apos;{text.slice(p.start, p.end)}&apos;: {p.message}
                    </div>
                ))}
            </div>
            {result && result.error === undefined && problems.length === 0 && (
                <QueryMatches result={result} symbolFile={symbolFile} />
            )}
        </div>
    );
}

export function Unsupported({ value, edit }: { value: unknown; edit: Editor }) {
    return (
        <div className="unsupported">
            <code>{value === undefined ? "(not set)" : JSON.stringify(value)}</code>
            <button className="link" onClick={() => edit.openText()}>
                Edit in launch.json
            </button>
        </div>
    );
}
