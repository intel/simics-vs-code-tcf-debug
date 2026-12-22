import * as React from "react";
import type { JsonPath } from "@/launchSettings/protocol";
import { type ContextScope, addContextTags, removeContextTag } from "@/contextChoices";
import { type ItemGrid, readContextScope, withContextScope } from "@/launchSettings/schema";
import { applyFocusLater, focusKey, focusLater } from "../focus";
import type { Editor } from "./controls";
import { ContextChecklist } from "./contextChecklist";
import { ContextQueryInput } from "./contextQueryInput";

/*
 * The "Applies to" row of a symbol file or path map rule: the contexts as
 * tags with the Pick button, which opens a checklist panel below the row, or
 * a context query with what it selects in a panel below the row. When the
 * agent cannot be read, the panel asks to allow Target Access instead. Each
 * change writes the whole item, so that the attributes of the other choice
 * are removed at the same time.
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
    const asking = panelOpen && !edit.canReadAgent;
    const checklistOpen = panelOpen && mode === "tags" && edit.canReadAgent;
    const allowKey = focusKey([...path, "allowTargetAccess"]);
    /** Opens the panel below the row; when it asks for Target Access, its Allow button gets the focus. */
    const openPanel = () => {
        if (!edit.canReadAgent) {
            focusLater(allowKey);
        }
        edit.setOpenPanel(panelKey);
    };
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
            openPanel();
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
        const queryPath = [...path, "contextQuery"];
        return (
            <ContextQueryInput
                value={"contextQuery" in scope ? scope.contextQuery : undefined}
                path={queryPath}
                write={(text) => write(text.trim() ? { contextQuery: text.trim() } : { contexts: [] })}
                address={edit.agent}
                data={edit.contextQueryData}
                run={edit.runContextQuery}
                connect={openPanel}
                symbolFile={symbolFile}
                suggestWhenEmpty={chosen === "query"}
                layout={(box, below) => (
                    <>
                        <div className="cell applies-to" style={boxColumns}>
                            {head}
                            {box}
                        </div>
                        {asking ? (
                            <AskTargetAccess
                                agent={edit.agent}
                                purpose="To see what this query selects"
                                allowKey={allowKey}
                                allow={() => {
                                    focusLater(focusKey(queryPath));
                                    edit.setOpenPanel(undefined);
                                    edit.allowTargetAccess();
                                }}
                                close={() => {
                                    edit.setOpenPanel(undefined);
                                    focusLater(focusKey(queryPath));
                                    applyFocusLater();
                                }}
                            />
                        ) : (
                            below && <div className="item-panel">{below}</div>
                        )}
                    </>
                )}
            />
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
                    onClick={() => (panelOpen ? edit.setOpenPanel(undefined) : openPanel())}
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
            {asking && (
                <AskTargetAccess
                    agent={edit.agent}
                    purpose="To list the contexts"
                    allowKey={allowKey}
                    allow={edit.allowTargetAccess}
                    close={closePanel}
                />
            )}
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

/**
 * The panel that asks to allow the editor to connect to the agent, when no
 * session to it runs and Target Access is off. "Not Now" and Escape close it
 * without a change. Allow gets the focus if asked for with focusLater.
 */
function AskTargetAccess({
    agent,
    purpose,
    allowKey,
    allow,
    close,
}: {
    agent: string;
    /** The start of the first sentence, what the connection is for. */
    purpose: string;
    /** The data-focus key of the Allow button. */
    allowKey: string;
    allow(): void;
    close(): void;
}) {
    const panel = React.useRef<HTMLDivElement>(null);
    const allowButton = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => {
        applyFocusLater();
        if (document.activeElement === allowButton.current) {
            panel.current?.scrollIntoView({ block: "nearest" });
        }
    }, []);
    return (
        <div
            ref={panel}
            className="item-panel panel ask"
            role="group"
            aria-label="Target Access"
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    close();
                }
            }}
        >
            <span className="codicon codicon-info" aria-hidden="true" />
            <p>
                {`${purpose}, the editor needs to connect to the agent at `}
                <b>{agent}</b>. No debug session to it is running.
            </p>
            <p className="muted">The editor only reads from the target. You can change this later in Target Access.</p>
            <div className="ask-buttons">
                <button ref={allowButton} data-focus={allowKey} onClick={allow}>
                    Allow and Connect
                </button>
                <button className="secondary" onClick={close}>
                    Not Now
                </button>
            </div>
        </div>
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
