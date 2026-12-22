import * as React from "react";
import type { JsonPath, Reply } from "@/launchSettings/protocol";
import type { TargetContext } from "@/contextChoices";
import type { ContextQueryData, ContextQueryResult } from "@/contextQuery";
import {
    type BrowsePick,
    type Field,
    type FieldKind,
    type ItemCell,
    type ItemGrid,
    browsePicks,
    fieldPath,
    itemGrid,
    parseInput,
} from "@/launchSettings/schema";
import { focusKey, focusLater } from "../focus";
import { AppliesTo } from "./appliesTo";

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
    /** Lists the contexts of the configuration's agent, to check in the panel of "Pick…"; `idsOnly` if only IDs can be typed instead. */
    listContexts(idsOnly: boolean): Promise<Reply<TargetContext[]>>;
    /** The configuration's agent, see agentAddress. */
    agent: string;
    /** True if the agent's contexts can be read, from a running session or with Target Access. */
    canReadAgent: boolean;
    /** Allows the editor to connect to the configuration's agent (Target Access). */
    allowTargetAccess(): void;
    /** The key of the list item whose panel below its "Applies to" row is open. Only one is open at a time. */
    openPanel?: string;
    setOpenPanel(key: string | undefined): void;
    /** What to complete a context query with, for a part after `parentQuery`. */
    contextQueryData(parentQuery: string): Promise<ContextQueryData>;
    /** What the agent selects with a context query, set while the configuration's agent can be read. */
    runContextQuery?(query: string): Promise<ContextQueryResult | undefined>;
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

/** A Browse button of a path field. */
function BrowseButton({ field, pick, path, edit }: { field: Field; pick: BrowsePick; path: JsonPath; edit: Editor }) {
    const label =
        field.browse === "file" ? "Browse..." : pick === "file" ? "Browse for a File..." : "Browse for a Folder...";
    return (
        <IconButton
            icon={pick === "file" ? "file" : "folder-opened"}
            label={label}
            onClick={() => edit.browse(path, pick)}
        />
    );
}

/**
 * A text box that writes its value when it loses focus or Enter is pressed.
 * Empty text removes the attribute, unless `emptyError` says it may not be
 * empty. The Browse buttons of the field follow it, unless `browseButtons`
 * is false.
 */
export function TextInput({
    field,
    value,
    path,
    edit,
    emptyError,
    browseButtons = true,
}: InputProps & { emptyError?: string; browseButtons?: boolean }) {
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

    const buttons = browseButtons
        ? browsePicks(field).map((pick) => (
              <BrowseButton key={pick} field={field} pick={pick} path={path} edit={edit} />
          ))
        : [];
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
            {buttons.length > 0 ? (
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

function CheckboxInput({ field, value, path, edit }: InputProps) {
    return (
        <input
            type="checkbox"
            checked={typeof value === "boolean" ? value : field.default === true}
            aria-label={field.label}
            data-focus={focusKey(path)}
            onChange={(e) => edit.set(path, e.target.checked)}
        />
    );
}

function Checkbox(props: InputProps) {
    return (
        <label className="checkbox">
            <CheckboxInput {...props} />
            <span>{props.field.description ?? props.field.label}</span>
        </label>
    );
}

/** A list with one grid per item, see itemGrid. */
function ObjectList({ field, value, edit }: { field: Field; value: unknown[] | undefined; edit: Editor }) {
    const rows = value ?? [];
    const columns = field.columns ?? [];
    const grid = itemGrid(columns);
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
                rows.map((row, r) => (
                    <ObjectItem
                        key={r}
                        field={field}
                        grid={grid}
                        row={row}
                        index={r}
                        edit={edit}
                        removeButton={removeButton(r)}
                    />
                ))
            ) : (
                <p className="empty">No items.</p>
            )}
            <IconButton icon="add" label="Add item" className="add" onClick={addItem} />
        </div>
    );
}

/** The label line above a control of a list item, empty without `field`. */
function ItemHead({ field }: { field?: Field }) {
    return (
        <div className="head">
            {field && <span title={field.description ?? ""}>{field.required ? `${field.label} *` : field.label}</span>}
        </div>
    );
}

/** A list item: a row with a cell per property, and below it the "Applies to" row. */
function ObjectItem({
    field,
    grid,
    row,
    index,
    edit,
    removeButton,
}: {
    field: Field;
    grid: ItemGrid;
    row: unknown;
    index: number;
    edit: Editor;
    removeButton: React.ReactNode;
}) {
    const style = { gridTemplateColumns: grid.template };
    const removeCell = (
        <div className="cell center">
            <ItemHead />
            {removeButton}
        </div>
    );
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
        return (
            <div className="item" style={style}>
                <div className="cell" style={{ gridColumn: "1 / -2" }}>
                    <ItemHead />
                    <Unsupported value={row} edit={edit} />
                </div>
                {removeCell}
            </div>
        );
    }
    const item = row as Record<string, unknown>;
    const path: JsonPath = [field.key, index];
    const cellView = (cell: ItemCell, i: number) => {
        switch (cell.kind) {
            case "field": {
                const props = { field: cell.field, value: item[cell.field.key], path: [...path, cell.field.key], edit };
                const kind = cell.field.kind;
                return (
                    <div key={i} className={kind === "boolean" ? "cell center" : "cell"}>
                        <ItemHead field={cell.field} />
                        {kind === "boolean" ? (
                            <div className="check">
                                <CheckboxInput {...props} />
                            </div>
                        ) : kind === "enum" ? (
                            <EnumInput {...props} />
                        ) : (
                            <TextInput {...props} browseButtons={false} />
                        )}
                    </div>
                );
            }
            case "browse":
                return (
                    <div key={i} className="cell center">
                        <ItemHead />
                        <BrowseButton
                            field={cell.field}
                            pick={cell.pick}
                            path={[...path, cell.field.key]}
                            edit={edit}
                        />
                    </div>
                );
            case "empty":
                return <div key={i} />;
            case "remove":
                return <React.Fragment key={i}>{removeCell}</React.Fragment>;
        }
    };
    return (
        <div className="item" style={style}>
            {grid.cells.map(cellView)}
            {grid.scope && <AppliesTo item={item} path={path} grid={grid} edit={edit} />}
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
