import * as React from "react";
import type { JsonPath } from "@/launchSettings/protocol";
import { type ContextScope, addContextTags, removeContextTag } from "@/contextChoices";
import { type ItemGrid, readContextScope, withContextScope } from "@/launchSettings/schema";
import { applyFocusLater, focusKey, focusLater } from "../focus";
import type { Editor } from "./controls";
import { ContextChecklist } from "./contextChecklist";

/*
 * The "Applies to" row of a symbol file or path map rule: the contexts as
 * tags with the Pick button, which opens a checklist panel below the row, or
 * a context query. Each change writes the whole item, so that the attributes
 * of the other choice are removed at the same time.
 */

type Mode = "tags" | "query";

export function AppliesTo({
    item,
    path,
    grid,
    edit,
}: {
    item: Record<string, unknown>;
    path: JsonPath;
    grid: ItemGrid;
    edit: Editor;
}) {
    const scope = readContextScope(item);
    const saved: Mode = "contextQuery" in scope ? "query" : "tags";
    /** The mode chosen with the link while launch.json still has the other one. */
    const [chosen, setChosen] = React.useState<Mode>();
    const switched = React.useRef(false);
    const mode = chosen ?? saved;
    const scopeKey = JSON.stringify(scope);
    React.useEffect(() => setChosen(undefined), [scopeKey]);
    React.useEffect(() => {
        if (switched.current) {
            switched.current = false;
            applyFocusLater();
        }
    }, [mode]);

    const write = (next: ContextScope) => edit.set(path, withContextScope(item, next));
    const panelKey = focusKey(path);
    const panelOpen = edit.openPanel === panelKey;
    const checklistOpen = panelOpen && mode === "tags";
    const pickButton = React.useRef<HTMLButtonElement>(null);
    const closePanel = () => {
        edit.setOpenPanel(undefined);
        pickButton.current?.focus();
    };
    // A query gets the focus in its box; picking opens the panel of "Pick…", which takes the focus itself.
    const switchTo = (next: Mode) => {
        if (next === "query") {
            if (panelOpen) {
                edit.setOpenPanel(undefined);
            }
            focusLater(focusKey([...path, "contextQuery"]));
            switched.current = true;
        } else {
            edit.setOpenPanel(panelKey);
        }
        setChosen(next);
    };
    const symbolFile = path[0] === "symbolFiles";
    const info = `The CPUs, processes and threads (TCF contexts) that ${symbolFile ? "these symbols are" : "this rule is"} for. Empty: all of them.`;
    const head = (
        <div className="head">
            <span>Applies to</span>
            <InfoIcon text={info} />
            {mode === "query" && <span>Matching query</span>}
            <button className="link end" onClick={() => switchTo(mode === "tags" ? "query" : "tags")}>
                {mode === "tags" ? "Use a query" : "Pick instead"}
            </button>
        </div>
    );
    const boxColumns = { gridColumn: `1 / ${grid.scopeEnd}` };
    if (mode === "query") {
        return (
            <div className="cell applies-to" style={boxColumns}>
                {head}
                <QueryText
                    value={"contextQuery" in scope ? scope.contextQuery : ""}
                    path={[...path, "contextQuery"]}
                    write={(text) => write(text.trim() ? { contextQuery: text.trim() } : { contexts: [] })}
                />
            </div>
        );
    }
    const tags = "contexts" in scope ? scope.contexts : [];
    // A symbol file has a path, a path map rule a source.
    const label = typeof item.path === "string" ? item.path : item.source;
    return (
        <>
            <div className="cell applies-to" style={boxColumns}>
                {head}
                <ContextTags tags={tags} path={[...path, "contexts"]} write={(contexts) => write({ contexts })} />
            </div>
            <div className="cell" style={{ gridColumn: `${grid.scopeEnd} / -1` }}>
                <div className="head" />
                <button
                    ref={pickButton}
                    className={panelOpen ? "secondary pick pressed" : "secondary pick"}
                    title="Check the contexts of the agent"
                    aria-expanded={panelOpen}
                    onClick={() => edit.setOpenPanel(panelOpen ? undefined : panelKey)}
                    onKeyDown={(e) => {
                        if (e.key === "Escape" && panelOpen) {
                            e.preventDefault();
                            closePanel();
                        }
                    }}
                >
                    <span className="codicon codicon-checklist" aria-hidden="true" />
                    {"Pick\u2026"}
                </button>
            </div>
            {checklistOpen && (
                <ContextChecklist
                    title={typeof label === "string" && label ? `Contexts for ${label}` : "Contexts"}
                    tags={tags}
                    address={edit.agent}
                    list={() => edit.listContexts(!symbolFile)}
                    ok={(contexts) => {
                        write({ contexts });
                        closePanel();
                    }}
                    close={closePanel}
                />
            )}
        </>
    );
}

/** The text box of a context query, written when it loses focus or Enter is pressed. */
function QueryText({ value, path, write }: { value: string; path: JsonPath; write(text: string): void }) {
    const [text, setText] = React.useState(value);
    /** The text written last, so leaving the box after Enter does not write it again. */
    const written = React.useRef<string>(undefined);
    React.useEffect(() => {
        written.current = undefined;
        setText(value);
    }, [value]);
    const save = () => {
        if (text.trim() !== value && text !== written.current) {
            written.current = text;
            write(text);
        }
    };
    return (
        <input
            type="text"
            value={text}
            spellCheck={false}
            aria-label="Matching query"
            data-focus={focusKey(path)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    save();
                }
            }}
            onBlur={save}
        />
    );
}

/** An info icon with a one-line hover below its label line, over the box there. */
function InfoIcon({ text }: { text: string }) {
    const [shown, setShown] = React.useState(false);
    const id = React.useId();
    return (
        <>
            <span
                className="codicon codicon-info info"
                tabIndex={0}
                role="img"
                aria-label="About Applies to"
                aria-describedby={shown ? id : undefined}
                onMouseEnter={() => setShown(true)}
                onMouseLeave={() => setShown(false)}
                onFocus={() => setShown(true)}
                onBlur={() => setShown(false)}
            />
            {shown && (
                <div id={id} className="info-hover" role="tooltip">
                    {text}
                </div>
            )}
        </>
    );
}

/**
 * The contexts as tags, each with a button that removes it, and a text box
 * after the last one. Enter, a comma or leaving the box makes the typed text
 * a tag; pasted text with commas becomes several. Backspace in the empty box
 * removes the last tag.
 */
function ContextTags({ tags, path, write }: { tags: string[]; path: JsonPath; write(tags: string[]): void }) {
    const [text, setText] = React.useState("");
    const input = React.useRef<HTMLInputElement>(null);
    // The tags written last, shown until launch.json has them, so quick edits build on each other.
    const savedKey = JSON.stringify(tags);
    const [written, setWritten] = React.useState<{ savedKey: string; tags: string[] }>();
    const shown = written?.savedKey === savedKey ? written.tags : tags;
    const update = (next: string[]) => {
        setWritten({ savedKey, tags: next });
        write(next);
    };
    const add = (typed: string) => {
        setText("");
        const next = addContextTags(shown, typed);
        if (next.length > shown.length) {
            update(next);
        }
    };
    return (
        <div
            className="tags"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    e.preventDefault();
                    input.current?.focus();
                }
            }}
        >
            {shown.map((tag, i) => (
                <span key={`${i}:${tag}`} className="tag" title={tag}>
                    <span className="tag-text">{tag}</span>
                    <button
                        className="tag-remove"
                        title="Remove"
                        aria-label={`Remove ${tag}`}
                        onClick={() => update(removeContextTag(shown, i))}
                    >
                        <span className="codicon codicon-close" aria-hidden="true" />
                    </button>
                </span>
            ))}
            <input
                ref={input}
                type="text"
                value={text}
                placeholder={shown.length === 0 ? "All contexts" : ""}
                spellCheck={false}
                aria-label="Applies to"
                data-focus={focusKey(path)}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) {
                        return;
                    }
                    if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        add(text);
                    } else if (e.key === "Backspace" && text === "" && shown.length > 0) {
                        e.preventDefault();
                        update(removeContextTag(shown, shown.length - 1));
                    }
                }}
                onPaste={(e) => {
                    const pasted = e.clipboardData.getData("text");
                    if (pasted.includes(",")) {
                        e.preventDefault();
                        const box = e.currentTarget;
                        const start = box.selectionStart ?? text.length;
                        const end = box.selectionEnd ?? text.length;
                        add(text.slice(0, start) + pasted + text.slice(end));
                    }
                }}
                onBlur={() => {
                    if (text.trim()) {
                        add(text);
                    }
                }}
            />
        </div>
    );
}
