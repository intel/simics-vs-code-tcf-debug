import * as React from "react";
import type { Reply } from "@/launchSettings/protocol";
import {
    type ContextChoice,
    type TargetContext,
    allCheckedState,
    contextChoices,
    filterChoices,
    pickedValues,
    selectedBadge,
    toggleAllChecked,
    toggleChecked,
} from "@/contextChoices";

/*
 * The panel that "Pick…" opens below the "Applies to" row: the contexts of
 * the agent as a checklist with a filter. The focus is in the filter or in
 * the list: Up and Down move in the list, Space checks there, and typing or
 * Up on the first row goes back to the filter. Enter is OK, Escape closes
 * without a change.
 */

export function ContextChecklist({
    title,
    tags,
    address,
    list,
    ok,
    close,
}: {
    title: string;
    /** The values checked when the contexts arrive. */
    tags: readonly string[];
    /** The agent of the configuration: when it changes, its contexts are read again. */
    address: string;
    list(): Promise<Reply<TargetContext[]>>;
    ok(checked: string[]): void;
    close(): void;
}) {
    const [loaded, setLoaded] = React.useState<{ choices: ContextChoice[] } | { error: string }>();
    const [checked, setChecked] = React.useState<string[]>([]);
    const [filter, setFilter] = React.useState("");
    const [active, setActive] = React.useState(0);
    const latestTags = React.useRef(tags);
    latestTags.current = tags;
    const panel = React.useRef<HTMLDivElement>(null);
    const filterBox = React.useRef<HTMLInputElement>(null);
    const listBox = React.useRef<HTMLUListElement>(null);
    const allBox = React.useRef<HTMLInputElement>(null);
    const listId = React.useId();

    React.useEffect(() => {
        let current = true;
        setLoaded(undefined);
        void list().then((reply) => {
            if (!current) {
                return;
            }
            if ("error" in reply) {
                setLoaded(reply);
                return;
            }
            const choices = contextChoices(reply.value, latestTags.current);
            setLoaded({ choices });
            setChecked(pickedValues(choices.filter((c) => c.picked)));
        });
        return () => {
            current = false;
        };
    }, [address]);
    React.useEffect(() => {
        panel.current?.scrollIntoView({ block: "nearest" });
        filterBox.current?.focus();
    }, [loaded]);

    const choices = loaded && "choices" in loaded ? loaded.choices : [];
    const rows = filterChoices(choices, filter);
    const all = allCheckedState(rows, checked);
    React.useEffect(() => {
        if (allBox.current) {
            allBox.current.indeterminate = all === "mixed";
        }
    }, [all]);
    React.useLayoutEffect(() => {
        document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const accept = () => ok(pickedValues(choices.filter((c) => checked.includes(c.value))));
    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.nativeEvent.isComposing) {
            return;
        }
        switch (e.key) {
            case "Escape":
                e.preventDefault();
                e.stopPropagation();
                close();
                return;
            case "Enter":
                if (loaded && "choices" in loaded && !(e.target instanceof HTMLButtonElement)) {
                    e.preventDefault();
                    accept();
                }
                return;
            case "ArrowDown":
            case "ArrowUp":
                if (e.key === "ArrowUp" && e.target === listBox.current && active === 0) {
                    e.preventDefault();
                    filterBox.current?.focus();
                } else if (rows.length > 0) {
                    e.preventDefault();
                    const next = e.target === listBox.current ? active + (e.key === "ArrowDown" ? 1 : -1) : active;
                    setActive(Math.max(0, Math.min(rows.length - 1, next)));
                    listBox.current?.focus();
                }
                return;
            case " ":
                if (e.target === listBox.current && rows[active]) {
                    e.preventDefault();
                    setChecked(toggleChecked(checked, rows[active].value));
                }
                return;
            default:
                if (e.target === listBox.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    filterBox.current?.focus();
                }
        }
    };

    if (!loaded || "error" in loaded) {
        return (
            <div ref={panel} className="item-panel panel" onKeyDown={onKeyDown}>
                {loaded ? loaded.error : "Reading the contexts\u2026"}
            </div>
        );
    }
    return (
        <div ref={panel} className="item-panel panel checklist" onKeyDown={onKeyDown}>
            <input
                ref={allBox}
                type="checkbox"
                checked={all === "checked"}
                disabled={rows.length === 0}
                aria-label="Check all"
                title="Check all"
                onChange={() => setChecked(toggleAllChecked(rows, checked))}
            />
            <input
                ref={filterBox}
                type="text"
                value={filter}
                placeholder="Type to filter contexts"
                spellCheck={false}
                aria-label="Filter the contexts"
                aria-controls={listId}
                onChange={(e) => {
                    setFilter(e.target.value);
                    setActive(0);
                }}
            />
            <span className="badge">{selectedBadge(checked)}</span>
            <button onClick={accept}>OK</button>
            <ul
                ref={listBox}
                id={listId}
                role="listbox"
                aria-label={title}
                aria-multiselectable="true"
                aria-activedescendant={rows.length > 0 ? `${listId}-${active}` : undefined}
                tabIndex={rows.length > 0 ? 0 : -1}
                hidden={rows.length === 0}
            >
                {rows.map((row, i) => (
                    <li
                        key={`${i}:${row.value}`}
                        id={`${listId}-${i}`}
                        role="option"
                        aria-selected={checked.includes(row.value)}
                        className={i === active ? "active" : undefined}
                        onClick={(e) => {
                            setActive(i);
                            if (!(e.target instanceof HTMLInputElement)) {
                                setChecked(toggleChecked(checked, row.value));
                            }
                        }}
                    >
                        <input
                            type="checkbox"
                            tabIndex={-1}
                            checked={checked.includes(row.value)}
                            onChange={() => setChecked(toggleChecked(checked, row.value))}
                        />
                        <span className="entry">
                            <span>{row.label}</span>
                            {row.description && <span className="muted">{row.description}</span>}
                        </span>
                    </li>
                ))}
            </ul>
            {rows.length === 0 && (
                <div className="muted none">{choices.length > 0 ? "No context matches." : "No contexts."}</div>
            )}
        </div>
    );
}
