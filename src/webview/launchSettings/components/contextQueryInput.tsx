import * as React from "react";
import type { JsonPath } from "@/launchSettings/protocol";
import {
    type AgentAnswer,
    CONTEXT_QUERY_AGENT_DELAY_MS,
    CONTEXT_QUERY_CHECK_DELAY_MS,
    type ContextQueryCompletion,
    type ContextQueryData,
    type ContextQueryProblem,
    type ContextQueryResult,
    applyCompletion,
    checkContextQuery,
    contextQueryCompletionPoint,
    contextQueryCompletions,
    contextQueryListing,
    contextQueryProblems,
    contextQueryResultIsEmpty,
    describeContextQueryResult,
} from "@/contextQuery";
import { focusKey } from "../focus";

/*
 * The text box of a context query in the "Applies to" row, with problems
 * marked in the text, suggestions below the box, and what the agent selects
 * with the query folded down below the row.
 */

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

/** What the agent selects with a context query, see contextQueryListing; a line that tells why when it counts none. */
function QueryMatches({ result, symbolFile }: { result: ContextQueryResult; symbolFile: boolean }) {
    const className = `query-matches${contextQueryResultIsEmpty(result, symbolFile) ? " note" : ""}`;
    const { count, listed, more, inner } = contextQueryListing(result, symbolFile, MAX_MATCHES);
    if (count === 0) {
        return <div className={className}>{describeContextQueryResult(result, symbolFile)}</div>;
    }
    return (
        <details className={className}>
            <summary>
                <span className="codicon codicon-chevron-right" aria-hidden="true" />
                <span>Matching contexts ({count})</span>
            </summary>
            {listed.length > 0 && (
                <ul>
                    {listed.map((m) => (
                        <li key={m.id}>
                            <span className="entry">
                                <span>{m.name ?? m.id}</span>
                                {m.name !== undefined && <span className="muted">{m.id}</span>}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {more > 0 && <div className="match-more">and {more} more</div>}
            {inner && <div className="match-more">{inner}</div>}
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
 * pressed, unless it has problems. Problems show once the user stops typing
 * or tries to write the query, and then follow the text until it is right.
 */
export function ContextQueryInput({
    value,
    path,
    write,
    address,
    data,
    run,
    connect,
    symbolFile,
    suggestWhenEmpty,
    layout,
}: {
    value: string | undefined;
    path: JsonPath;
    write(text: string): void;
    /** The agent of the configuration: when it changes, its contexts are read again. */
    address: string;
    /** What to suggest while typing or on Ctrl+Space. */
    data(parentQuery: string): Promise<ContextQueryData>;
    /** Asks the agent what the query selects; unset while the agent cannot be read. */
    run?(query: string): Promise<ContextQueryResult | undefined>;
    /** Called by the link shown instead of the agent's answer when `run` is unset. */
    connect(): void;
    symbolFile: boolean;
    /** Suggest also when the empty box gets the focus. */
    suggestWhenEmpty?: boolean;
    /** Places the box, and what is shown below the row if anything. */
    layout(box: React.ReactNode, below: React.ReactNode | undefined): React.ReactNode;
}) {
    const shown = value ?? "";
    const [text, setText] = React.useState(shown);
    const [revealed, setRevealed] = React.useState(() => checkContextQuery(shown).length > 0);
    const [hover, setHover] = React.useState<{ message: string; left: number; below?: boolean }>();
    const [suggest, setSuggest] = React.useState<Suggestions>();
    const input = React.useRef<HTMLInputElement>(null);
    const mirror = React.useRef<HTMLDivElement>(null);
    const hoverBox = React.useRef<HTMLDivElement>(null);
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
    const [answer, setAnswer] = React.useState<AgentAnswer>();
    const query = text.trim();
    const result = answer?.query === query ? answer.result : undefined;
    const problems = React.useMemo(() => contextQueryProblems(text, answer), [text, answer]);
    const visible = revealed ? problems : [];

    // Another agent has other contexts.
    React.useEffect(() => {
        queryData.current.clear();
        setAnswer(undefined);
    }, [address]);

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
                    setAnswer(found && { query, result: found });
                }
            });
        }, CONTEXT_QUERY_AGENT_DELAY_MS);
        return () => {
            current = false;
            clearTimeout(t);
        };
    }, [query, canRun, address]);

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
    // The hover goes below the box when the scrolled form would cut it off above.
    React.useLayoutEffect(() => {
        const box = hoverBox.current;
        const pane = box?.closest(".details");
        if (
            hover &&
            !hover.below &&
            box &&
            pane &&
            box.getBoundingClientRect().top < pane.getBoundingClientRect().top
        ) {
            setHover({ ...hover, below: true });
        }
    }, [hover]);

    const change = (next: string) => {
        setText(next);
        clearTimeout(timer.current);
        if (revealed && contextQueryProblems(next, answer).length > 0) {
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
        const next = applyCompletion(text, { ...suggest, text: item.text });
        pendingCursor.current = next.cursor;
        change(next.text);
        if (item.continues) {
            openSuggestions(next.text, next.cursor);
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
            case "Tab": {
                if (e.shiftKey) {
                    return false;
                }
                const item = suggest.items[suggest.active];
                // Enter on what is typed already saves the query, as without suggestions.
                if (e.key === "Enter" && !item.continues && text.slice(suggest.start, suggest.end) === item.text) {
                    closeSuggestions();
                    return false;
                }
                pick(item);
                break;
            }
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
                const message = span.dataset.problem ?? "";
                const left = Math.max(r.left, box.left) - box.left;
                setHover((h) => (h?.message === message && h.left === left ? h : { message, left }));
                return;
            }
        }
        setHover(undefined);
    };

    const below =
        query === "" || problems.length > 0 ? undefined : !run ? (
            <div className="query-matches">
                <button className="link" onClick={connect}>
                    Connect to the agent
                </button>{" "}
                to see what this query selects
            </div>
        ) : result && result.error === undefined ? (
            <QueryMatches result={result} symbolFile={symbolFile} />
        ) : undefined;
    const box = (
        <div className="input">
            <div className="query-input">
                <input
                    ref={input}
                    type="text"
                    className={visible.length > 0 ? "invalid" : undefined}
                    value={text}
                    spellCheck={false}
                    role="combobox"
                    aria-label="Matching query"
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
                        if (e.nativeEvent.isComposing || suggestKey(e)) {
                            return;
                        }
                        if (e.key === " " && e.ctrlKey) {
                            e.preventDefault();
                            openSuggestions(text, e.currentTarget.selectionStart ?? text.length);
                        } else if (e.key === "Enter") {
                            save();
                        }
                    }}
                    onFocus={() => {
                        queryData.current.clear();
                        if (suggestWhenEmpty && text === "") {
                            openSuggestions(text, 0);
                        }
                    }}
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
                    <div
                        ref={hoverBox}
                        className={hover.below ? "query-hover below" : "query-hover"}
                        role="tooltip"
                        style={{ left: hover.left }}
                    >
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
        </div>
    );
    return layout(box, below);
}
