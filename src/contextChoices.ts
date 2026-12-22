/*
 * The items of the context picker shared by function breakpoints, symbol
 * files and the launch configurations form. No vscode imports, so that it
 * can be tested and used by the webview.
 */

import { compareFuzzyMatches, fuzzyMatch } from "./fuzzyMatch";

/** A context the agent offers to pick, from the getSymbolContexts or getFunctionBreakpointContexts request. */
export interface TargetContext {
    id: string;
    name: string;
    /** The DAP thread of the context, if it has one. */
    threadId?: number;
}

/** The contexts something applies to: listed IDs or names (empty for all), or a TCF context query. */
export type ContextScope = { contexts: string[] } | { contextQuery: string };

export interface ContextChoice {
    label: string;
    description?: string;
    detail?: string;
    /** What picking the item gives: the checked ID or name it matched, else the context ID. */
    value: string;
    picked: boolean;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Compares runs of digits by their number (`cpu2` before `cpu10`) and the rest by code unit (`B`, `Xorg`, `a`, `bash`). */
export function caseSensitiveNaturalCompare(a: string, b: string): number {
    const runsA = a.match(/\d+|\D+/g) ?? [];
    const runsB = b.match(/\d+|\D+/g) ?? [];
    for (let i = 0; i < Math.min(runsA.length, runsB.length); i++) {
        const [runA, runB] = [runsA[i], runsB[i]];
        let order: number;
        if (/^\d/.test(runA) && /^\d/.test(runB)) {
            const [numberA, numberB] = [runA.replace(/^0+/, ""), runB.replace(/^0+/, "")];
            order = numberA.length - numberB.length || byCodeUnit(numberA, numberB);
        } else {
            order = byCodeUnit(runA, runB);
        }
        if (order !== 0) {
            return order;
        }
    }
    return a.length - b.length || byCodeUnit(a, b);
}

/**
 * The items of the context checklist: the selected call-stack context first,
 * then the agent's contexts sorted by name with caseSensitiveNaturalCompare
 * (`cpu2` before `cpu10`, `Xorg` before `bash`), then
 * checked entries the agent does not have, so that editing never drops
 * part of a scope silently. A checked entry matches a context by ID, or else
 * by name, and is kept as it was written.
 */
export function contextChoices(
    contexts: readonly TargetContext[],
    checked: readonly string[],
    selectedId?: string,
): ContextChoice[] {
    const ids = new Set(contexts.map((context) => context.id));
    const matched = new Set<string>();
    const entryFor = (context: TargetContext): string | undefined => {
        const entry = checked.find((e) => e === context.id) ?? checked.find((e) => !ids.has(e) && e === context.name);
        if (entry !== undefined) {
            matched.add(entry);
        }
        return entry;
    };
    const selected = contexts.find((context) => context.id === selectedId);
    const sorted = contexts
        .filter((context) => context !== selected)
        .sort((a, b) => caseSensitiveNaturalCompare(a.name, b.name) || caseSensitiveNaturalCompare(a.id, b.id));
    const ordered = selected ? [selected, ...sorted] : sorted;
    const choices: ContextChoice[] = ordered.map((context) => {
        const entry = entryFor(context);
        const choice: ContextChoice = {
            label: context.name,
            description: context.id,
            value: entry ?? context.id,
            picked: entry !== undefined,
        };
        if (context === selected) {
            choice.description = "Selected call-stack context";
            choice.detail = context.id;
        }
        return choice;
    });
    return [
        ...choices,
        ...checked
            .filter((entry) => !matched.has(entry))
            .map((entry) => ({
                label: entry,
                description: "Not found on the agent",
                value: entry,
                picked: true,
            })),
    ];
}

/** The distinct values of picked items, in order. */
export function pickedValues(choices: readonly Pick<ContextChoice, "value">[]): string[] {
    return [...new Set(choices.map((choice) => choice.value))];
}

/** A choice that matches the filter, with the indexes of the matched characters of its label. */
export interface FilteredChoice<T> {
    choice: T;
    label: number[];
}

/**
 * Returns the choices whose label matches `filter` with `fuzzyMatch()`, the
 * best matches first (see `compareFuzzyMatches()`), else in their order. The
 * ID, description and detail are not matched, so status text is not either.
 */
export function fuzzyFilterChoices<T extends Pick<ContextChoice, "label">>(
    choices: readonly T[],
    filter: string,
): FilteredChoice<T>[] {
    const rows: FilteredChoice<T>[] = [];
    for (const choice of choices) {
        const label = fuzzyMatch(choice.label, filter);
        if (label) {
            rows.push({ choice, label });
        }
    }
    return rows.sort((a, b) => compareFuzzyMatches(a.label, b.label));
}

/** The state of the checkbox for all `rows`: checked if all of them are, mixed if only some are. */
export function allCheckedState(
    rows: readonly Pick<ContextChoice, "value">[],
    checked: readonly string[],
): "checked" | "mixed" | "unchecked" {
    const count = rows.filter((row) => checked.includes(row.value)).length;
    return count === 0 ? "unchecked" : count === rows.length ? "checked" : "mixed";
}

/** `checked` after a click on the checkbox for all `rows`: without them if all were checked, else with all of them. */
export function toggleAllChecked(rows: readonly Pick<ContextChoice, "value">[], checked: readonly string[]): string[] {
    const values = rows.map((row) => row.value);
    if (allCheckedState(rows, checked) === "checked") {
        return checked.filter((value) => !values.includes(value));
    }
    return [...new Set([...checked, ...values])];
}

/** `checked` with `value` added, or removed if it was there. */
export function toggleChecked(checked: readonly string[], value: string): string[] {
    return checked.includes(value) ? checked.filter((v) => v !== value) : [...checked, value];
}

/** The badge of the checklist, with the number of checked values. */
export function selectedBadge(checked: readonly string[]): string {
    return `${new Set(checked).size} Selected`;
}

/** Parses a comma-separated list of context IDs or names. */
function parseContextList(text: string): string[] {
    return [
        ...new Set(
            text
                .split(",")
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0),
        ),
    ];
}

/** `tags` with the contexts of the comma-separated `text` added at the end, except those already there. */
export function addContextTags(tags: readonly string[], text: string): string[] {
    return [...new Set([...tags, ...parseContextList(text)])];
}

/** `tags` without the one at `index`. */
export function removeContextTag(tags: readonly string[], index: number): string[] {
    return tags.filter((_, i) => i !== index);
}

/** "all contexts", the listed contexts, or "contexts matching <query>". */
export function describeContextScope(scope: { contexts?: readonly string[]; contextQuery?: string }): string {
    if (scope.contextQuery !== undefined) {
        return `contexts matching ${scope.contextQuery}`;
    }
    return scope.contexts && scope.contexts.length > 0 ? scope.contexts.join(", ") : "all contexts";
}

export interface ScopeMenuItem {
    label: string;
    description?: string;
    /** A scope to accept at once, or the next step: the checklist or the context query input. */
    action: { scope: ContextScope } | { step: "pick" | "query" };
    /** The item that stands for the scope the menu starts with. */
    active?: boolean;
}

/**
 * The first step of the context picker: all contexts, the selected
 * call-stack context, the current scope if it is neither of those, and the
 * steps to check contexts or enter a context query. Labels have codicons.
 */
export function scopeMenuItems(
    scope: ContextScope,
    contexts: readonly TargetContext[],
    selectedId?: string,
): ScopeMenuItem[] {
    const selected = contexts.find((context) => context.id === selectedId);
    const checked = "contexts" in scope ? scope.contexts : [];
    const isAll = "contexts" in scope && checked.length === 0;
    const isSelected = selected !== undefined && checked.length === 1 && checked[0] === selected.id;
    const items: ScopeMenuItem[] = [];
    if (!isAll && !isSelected) {
        const names = checked.map((entry) => contexts.find((context) => context.id === entry)?.name ?? entry);
        items.push({
            label: `$(check) ${"contextQuery" in scope ? `Contexts matching ${scope.contextQuery}` : names.join(", ")}`,
            description: "Current",
            action: { scope },
            active: true,
        });
    }
    items.push({
        label: "$(globe) All contexts",
        description: "No context filter",
        action: { scope: { contexts: [] } },
        active: isAll,
    });
    if (selected) {
        items.push({
            label: `$(debug-stackframe) ${selected.name}`,
            description: `Selected call-stack context (${selected.id})`,
            action: { scope: { contexts: [selected.id] } },
            active: isSelected,
        });
    }
    items.push(
        { label: "$(checklist) Pick Contexts...", description: "Check one or more contexts", action: { step: "pick" } },
        {
            label: "$(filter) Context Query...",
            description: "Enter a TCF context query",
            action: { step: "query" },
        },
    );
    return items;
}
