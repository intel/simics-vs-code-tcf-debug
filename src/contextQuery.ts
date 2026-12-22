/*
 * Checks TCF context queries as the user types them, so that mistakes are
 * shown before the agent gets the query. The grammar is the one of the
 * Context Query service; where the agent's parser (tcf/services/contextquery.c)
 * is more lenient than the grammar, for example names that start with a
 * digit, the agent's parser is followed. HasState values are checked too.
 */

import { caseSensitiveNaturalCompare } from "./contextChoices";

/** A wrong part of a context query, as offsets into the checked text. */
export interface ContextQueryProblem {
    start: number;
    end: number;
    message: string;
}

/** A name or value of a query and where it is. */
interface Text {
    value: string;
    start: number;
    end: number;
}

const SEPARATORS = "/,=";

/** How long after the last key press the problems of a typed query are shown. */
export const CONTEXT_QUERY_CHECK_DELAY_MS = 5000;

class QuerySyntaxError extends Error {
    constructor(readonly problem: ContextQueryProblem) {
        super(problem.message);
    }
}

/**
 * Returns the problems of the context query `text`, in the order they occur,
 * or none if the agent accepts it. Parsing stops at the first syntax error,
 * so only the problems before it and that error are reported. Space around
 * the query is ignored, like the callers trim it before saving.
 */
export function checkContextQuery(text: string): ContextQueryProblem[] {
    const offset = text.length - text.trimStart().length;
    const parser = new Parser(text.trim());
    parser.parse();
    return parser.problems
        .sort((a, b) => a.start - b.start)
        .map((p) => ({ ...p, start: p.start + offset, end: p.end + offset }));
}

/** Describes `problem` of `query` in one line, for places that cannot highlight it. */
export function formatContextQueryProblem(query: string, problem: ContextQueryProblem): string {
    return `Column ${problem.start + 1}, '${query.slice(problem.start, problem.end)}': ${problem.message}`;
}

/** A context a query can select, for completions. */
export interface QueryContext {
    id: string;
    /** The Name property of the context, if it has one. */
    name?: string;
    /** Part of the target's software, such as an OS awareness process; offered after the other contexts. */
    software?: boolean;
}

/** What completions of a context query are made of, from the getContextQueryData request. */
export interface ContextQueryData {
    /** The attributes the agent compares, from ContextQuery.getAttrNames. */
    attributes: string[];
    /** All contexts of the session. */
    contexts: QueryContext[];
    /** The IDs of the contexts the part at the cursor can select, if the agent could tell. */
    partContextIds?: string[];
}

/** The attributes offered without an agent that lists them: RunControl context properties. */
export const DEFAULT_QUERY_ATTRIBUTES = ["ID", "ParentID", "ProcessID", "Name", "HasState"];

/** Attributes of the Simics agent that are not documented and may go away, so they are never offered (lower case). */
const HIDDEN_QUERY_ATTRIBUTES = new Set(["idlist", "treeid"]);

/** A context a query selects, from the runContextQuery request. */
export interface ContextQueryMatch {
    id: string;
    name?: string;
    /**
     * True if the context has a memory map of its own (its ProcessID is its
     * ID). The agent adds a symbol file scoped by a query only to the memory
     * maps of such contexts; their threads use it from there. Unset if the
     * agent does not report the ProcessID.
     */
    ownMemoryMap?: boolean;
    /** The ProcessID if it is another context: the one whose symbol files this context uses. */
    processId?: string;
    /** No state, inside a context with state, such as a register group. */
    inner?: boolean;
}

/** What the agent makes of a context query: the contexts it selects, or why it refuses the query. */
export interface ContextQueryResult {
    error?: string;
    matches: ContextQueryMatch[];
}

/** How long after the last key press a typed query is sent to the agent. */
export const CONTEXT_QUERY_AGENT_DELAY_MS = 300;

/**
 * Returns the contexts with `ids`, as ContextQuery.query replies them, in the
 * order of `order` and with the properties `info` knows. IDs not in `order`
 * come last, in the agent's order.
 */
export function contextQueryMatches(
    ids: readonly string[],
    info: (id: string) => { Name?: string; ProcessID?: string } | undefined,
    order: readonly string[],
): ContextQueryMatch[] {
    const position = new Map(order.map((id, i) => [id, i]));
    const rank = (id: string) => position.get(id) ?? order.length;
    return [...new Set(ids)]
        .sort((a, b) => rank(a) - rank(b))
        .map((id) => {
            const ctx = info(id);
            return {
                id,
                ...(ctx?.Name !== undefined && { name: ctx.Name }),
                ...(ctx?.ProcessID !== undefined && { ownMemoryMap: ctx.ProcessID === id }),
                ...(ctx?.ProcessID !== undefined && ctx.ProcessID !== id && { processId: ctx.ProcessID }),
            };
        });
}

/**
 * Describes `result` in one line. For a symbol file it also tells which of
 * the selected contexts get the file, and whose symbol files the others use,
 * see ContextQueryMatch.ownMemoryMap.
 */
export function describeContextQueryResult(result: ContextQueryResult, symbolFile = false): string {
    if (result.error !== undefined) {
        return `The agent refuses the query: ${result.error}`;
    }
    const n = result.matches.length;
    const selects = n === 0 ? "Selects no contexts" : `Selects ${n} context${n === 1 ? "" : "s"}`;
    if (!symbolFile || n === 0 || result.matches.every((m) => m.ownMemoryMap === undefined)) {
        return selects;
    }
    const added = result.matches.filter((m) => m.ownMemoryMap).length;
    const others = result.matches.filter((m) => m.processId !== undefined);
    const processes = [...new Set(others.map((m) => m.processId))];
    const filesOf = processes.length === 1 ? processes[0] : `${processes.length} other contexts`;
    const k = others.length;
    const use = k === n ? (n === 1 ? "it uses" : "they use") : k === 1 ? "1 uses" : `${k} use`;
    if (added === 0) {
        const none = n === 1 ? "is not added to it" : "is added to none of them";
        const target = processes.length === 1 ? processes[0] : "those";
        return `${selects}, but the symbol file ${none}: ${use} the symbol files of ${filesOf}; select ${target} instead`;
    }
    const which = added === n ? (n === 1 ? "it" : "all of them") : `${added} of them`;
    if (k === 0) {
        return `${selects}; the symbol file is added to ${which}`;
    }
    return `${selects}; the symbol file is added to ${which}, ${use} the symbol files of ${filesOf}`;
}

/** True if `result` is worth a warning: the query selects nothing, or no context gets the symbol file. */
export function contextQueryResultIsEmpty(result: ContextQueryResult, symbolFile = false): boolean {
    return result.matches.length === 0 || (symbolFile && result.matches.every((m) => m.ownMemoryMap === false));
}

/** What the agent made of a query, while it is the typed one. */
export interface AgentAnswer {
    /** The query, trimmed. */
    query: string;
    result: ContextQueryResult;
}

/**
 * Returns the problems of the query `text` (see checkContextQuery), or else
 * the agent's refusal of it, as a problem of the whole query. The picker and
 * the launch configurations editor keep problems shown while there are any.
 */
export function contextQueryProblems(text: string, agent: AgentAnswer | undefined): ContextQueryProblem[] {
    const found = checkContextQuery(text);
    const query = text.trim();
    if (found.length > 0 || agent?.query !== query || agent.result.error === undefined) {
        return found;
    }
    const start = text.length - text.trimStart().length;
    return [{ start, end: start + query.length, message: describeContextQueryResult(agent.result) }];
}

/** What the list below a query shows of what it selects. */
export interface ContextQueryListing {
    /** The selected contexts; for a symbol file, only those that get it. */
    count: number;
    /** The first of the counted contexts that are not inner ones. */
    listed: ContextQueryMatch[];
    /** How many more are not listed. */
    more: number;
    /** Tells how many inner contexts are counted but not listed, if any. */
    inner?: string;
}

/** Returns what the list below a query shows of `result`, at most `max` contexts. */
export function contextQueryListing(result: ContextQueryResult, symbolFile: boolean, max: number): ContextQueryListing {
    const counted = symbolFile ? result.matches.filter((m) => m.ownMemoryMap !== false) : result.matches;
    const outer = counted.filter((m) => !m.inner);
    const n = counted.length - outer.length;
    const contexts = `${n} context${n === 1 ? "" : "s"} without state`;
    return {
        count: counted.length,
        listed: outer.slice(0, max),
        more: Math.max(0, outer.length - max),
        ...(n > 0 && {
            inner: outer.length > 0 ? `and ${contexts} inside them` : `${contexts} inside contexts with state`,
        }),
    };
}

/** Returns `text` with `completion` in it, and the offset after it. */
export function applyCompletion(
    text: string,
    completion: { start: number; end: number; text: string },
): { text: string; cursor: number } {
    return {
        text: text.slice(0, completion.start) + completion.text + text.slice(completion.end),
        cursor: completion.start + completion.text.length,
    };
}

/** Where a completion goes in a context query. */
export interface ContextQueryCompletionPoint {
    /** A part's first name (a wildcard, a context name or an attribute), an attribute after ',', or a value. */
    kind: "part" | "attribute" | "value";
    /** The offsets of the text a completion replaces. */
    start: number;
    end: number;
    /** The text before the cursor that completions must match, without quotes and escapes. */
    typed: string;
    /** The attribute of a value. */
    attribute?: string;
    /** The parts before the cursor's part: "" if there are none, "/" for a part below the root. */
    parentQuery: string;
}

export interface ContextQueryCompletion {
    label: string;
    /** Replaces the text from the start to the end of the completion point. */
    text: string;
    detail?: string;
    /** True if more is to be typed right after it, such as the value after "HasState=". */
    continues?: boolean;
}

/** The end of the quoted string at `start`: after the closing quote, or the end of `text`. */
function quotedEnd(text: string, start: number): number {
    for (let i = start + 1; i < text.length; i++) {
        if (text[i] === "\\") {
            i++;
        } else if (text[i] === '"') {
            return i + 1;
        }
    }
    return text.length;
}

/** The text of a name or value without quotes and escapes. */
function unquote(raw: string): string {
    if (!raw.startsWith('"')) {
        return raw;
    }
    let value = "";
    for (let k = 1; k < raw.length && raw[k] !== '"'; k++) {
        if (raw[k] === "\\" && k + 1 < raw.length) {
            k++;
        }
        value += raw[k];
    }
    return value;
}

/** `text` as a name or value of a query: quoted unless it is a symbol. */
function quoteQueryText(text: string): string {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) ? text : `"${text.replace(/[\\"]/g, "\\$&")}"`;
}

/**
 * Returns where a completion at offset `cursor` of the query `text` goes, or
 * undefined if nothing can be completed there. Only the text before the
 * cursor decides; the rest of the name or value at the cursor is replaced.
 */
export function contextQueryCompletionPoint(text: string, cursor: number): ContextQueryCompletionPoint | undefined {
    const first = text.length - text.trimStart().length;
    if (cursor < first || cursor > text.length) {
        return undefined;
    }
    let partStart = first;
    let tokenStart = first;
    let kind: "part" | "attribute" | "value" = "part";
    let attribute: string | undefined;
    for (let i = first; i < cursor;) {
        const c = text[i];
        if (c === '"') {
            const end = quotedEnd(text, i);
            if (end > cursor || text[end - 1] !== '"' || end === i + 1) {
                break;
            }
            i = end;
            continue;
        }
        if (c === "/") {
            partStart = tokenStart = i + 1;
            kind = "part";
            attribute = undefined;
        } else if (c === ",") {
            tokenStart = i + 1;
            kind = "attribute";
            attribute = undefined;
        } else if (c === "=") {
            attribute = unquote(text.slice(tokenStart, i));
            tokenStart = i + 1;
            kind = "value";
        }
        i++;
    }
    const parentQuery = partStart === first ? "" : partStart - 1 === first ? "/" : text.slice(first, partStart - 1);
    const typed = unquote(text.slice(tokenStart, cursor));
    let end = tokenStart;
    while (end < text.length && !SEPARATORS.includes(text[end])) {
        end = text[end] === '"' ? quotedEnd(text, end) : end + 1;
    }
    return { kind, start: tokenStart, end: Math.max(end, cursor), typed, attribute, parentQuery };
}

/**
 * Returns the query that selects the contexts a part after `parentQuery`
 * can match, or undefined if it can match any context.
 */
export function partContextsQuery(parentQuery: string): string | undefined {
    return parentQuery === "" ? undefined : parentQuery === "/" ? "/*" : `${parentQuery}/*`;
}

/**
 * Returns the completions for `point` from `data` whose label contains the
 * typed text, ignoring case: the one whose label is the typed text first, as
 * its detail tells which context it is, then `*` and `**`, then the
 * attributes, then the contexts, then the software contexts, each sorted by
 * label with caseSensitiveNaturalCompare (`Xorg` before `bash`). Attributes
 * whose name ends in ID or Name are completed with the IDs or names of the
 * contexts.
 */
export function contextQueryCompletions(
    point: ContextQueryCompletionPoint,
    data: ContextQueryData,
): ContextQueryCompletion[] {
    const partIds = data.partContextIds && new Set(data.partContextIds);
    const partContexts = data.contexts.filter((c) => !partIds || partIds.has(c.id));
    const offered = data.attributes.filter((a) => a !== "*" && !HIDDEN_QUERY_ATTRIBUTES.has(a.toLowerCase()));
    const attributes = [...new Set(offered)].map((a) => ({
        label: `${a}=`,
        text: `${quoteQueryText(a)}=`,
        detail: "Attribute",
        continues: true,
    }));
    const isSoftware = new Set<ContextQueryCompletion>();
    const ids = (contexts: QueryContext[]) =>
        contexts.map((c) => {
            const item = { label: c.id, text: quoteQueryText(c.id), detail: c.name };
            if (c.software) {
                isSoftware.add(item);
            }
            return item;
        });
    const wildcards: ContextQueryCompletion[] = [
        { label: "*", text: "*", detail: "Any context, exactly one level" },
        { label: "**", text: "**", detail: "Any contexts, zero or more levels" },
    ];
    let items: ContextQueryCompletion[];
    switch (point.kind) {
        case "part":
            items = [...wildcards, ...attributes, ...contextNames(partContexts, isSoftware)];
            break;
        case "attribute":
            items = attributes;
            break;
        case "value": {
            const attribute = point.attribute?.toLowerCase() ?? "";
            if (attribute === "hasstate") {
                items = [
                    { label: "true", text: "true", detail: "Contexts that can run and be stopped" },
                    { label: "false", text: "false", detail: "Contexts that cannot" },
                ];
            } else if (attribute === "id") {
                items = ids(partContexts);
            } else if (attribute === "name") {
                items = contextNames(partContexts, isSoftware);
            } else if (attribute.endsWith("id")) {
                // Such as ParentID, ProcessID and AncestorID: another context.
                items = ids(data.contexts);
            } else if (attribute.endsWith("name")) {
                // As for ParentName and AncestorName, the agent compares the ID of a context without a name.
                items = contextNames(
                    data.contexts.map((c) => ({ ...c, name: c.name || c.id })),
                    isSoftware,
                );
            } else {
                items = [];
            }
            break;
        }
    }
    const typed = point.typed.toLowerCase();
    const isWildcard = new Set<ContextQueryCompletion>(wildcards);
    const isAttribute = new Set<ContextQueryCompletion>(attributes);
    const exact: ContextQueryCompletion[] = [];
    const wildcardMatches: ContextQueryCompletion[] = [];
    const attributeMatches: ContextQueryCompletion[] = [];
    const otherMatches: ContextQueryCompletion[] = [];
    for (const item of items) {
        if (item.label === point.typed) {
            exact.push(item);
        } else if (item.label.toLowerCase().includes(typed)) {
            (isWildcard.has(item) ? wildcardMatches : isAttribute.has(item) ? attributeMatches : otherMatches).push(
                item,
            );
        }
    }
    const byLabel = (a: ContextQueryCompletion, b: ContextQueryCompletion) =>
        caseSensitiveNaturalCompare(a.label, b.label);
    const softwareLast = (a: ContextQueryCompletion, b: ContextQueryCompletion) =>
        Number(isSoftware.has(a)) - Number(isSoftware.has(b)) || byLabel(a, b);
    return [...exact, ...wildcardMatches, ...attributeMatches.sort(byLabel), ...otherMatches.sort(softwareLast)];
}

/**
 * The names of `contexts` as completions, each once, with the ID of the
 * context that has it. Adds the names that only software contexts have to
 * `software`.
 */
function contextNames(contexts: QueryContext[], software: Set<ContextQueryCompletion>): ContextQueryCompletion[] {
    const byName = new Map<string, QueryContext[]>();
    for (const c of contexts) {
        if (c.name) {
            byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
        }
    }
    return [...byName].map(([name, named]) => {
        const item = {
            label: name,
            text: quoteQueryText(name),
            detail: named.length === 1 ? named[0].id : `${named.length} contexts`,
        };
        if (named.every((c) => c.software)) {
            software.add(item);
        }
        return item;
    });
}

class Parser {
    readonly problems: ContextQueryProblem[] = [];
    private i = 0;

    constructor(private readonly q: string) {}

    parse(): void {
        if (!this.q) {
            return;
        }
        try {
            if (this.q[this.i] === "/") {
                this.i++;
            }
            this.part();
            while (this.i < this.q.length) {
                // part() stops at a '/' or the end.
                this.i++;
                this.part();
            }
        } catch (e) {
            if (!(e instanceof QuerySyntaxError)) {
                throw e;
            }
            this.problems.push(e.problem);
        }
    }

    private fail(start: number, end: number, message: string): never {
        throw new QuerySyntaxError({ start, end: Math.max(end, start + 1), message });
    }

    private atSeparatorOrEnd(): boolean {
        return this.i >= this.q.length || SEPARATORS.includes(this.q[this.i]);
    }

    /** Fails unless something other than a separator comes next. */
    private expect(what: string): void {
        if (!this.atSeparatorOrEnd()) {
            return;
        }
        if (this.i >= this.q.length) {
            this.fail(this.q.length - 1, this.q.length, `Expected ${what} after '${this.q[this.q.length - 1]}'`);
        }
        this.fail(this.i, this.i + 1, `Expected ${what}, not '${this.q[this.i]}'`);
    }

    /** The end of the text from `from` up to the next separator. */
    private tokenEnd(from: number): number {
        let end = from;
        while (end < this.q.length && !SEPARATORS.includes(this.q[end])) {
            end++;
        }
        return end;
    }

    private part(): void {
        this.expect("a context name, a property or a wildcard");
        if (this.q[this.i] === "*") {
            const start = this.i++;
            if (this.q[this.i] === "*") {
                this.i++;
            }
            if (this.i < this.q.length && this.q[this.i] !== "/") {
                this.fail(start, this.tokenEnd(start), "* and ** are the only wildcards, and stand alone between '/'");
            }
            return;
        }
        for (;;) {
            this.property();
            if (this.i >= this.q.length || this.q[this.i] === "/") {
                return;
            }
            if (this.q[this.i] !== ",") {
                this.fail(this.i, this.tokenEnd(this.i), "Expected ',' or '/' here");
            }
            this.i++;
            this.expect("a property");
        }
    }

    private property(): void {
        const name = this.q[this.i] === '"' ? this.quoted() : this.symbol();
        if (this.q[this.i] !== "=") {
            return;
        }
        this.i++;
        this.expect("a value");
        const value = this.value();
        if (this.q[this.i] === "=") {
            this.fail(this.i, this.tokenEnd(this.i + 1), "A property can have only one value");
        }
        this.checkAttribute(name, value);
    }

    private value(): Text {
        const c = this.q[this.i];
        if (c >= "0" && c <= "9") {
            return this.number();
        }
        return c === '"' ? this.quoted() : this.symbol();
    }

    private symbol(): Text {
        const start = this.i;
        while (this.i < this.q.length && /[A-Za-z0-9_]/.test(this.q[this.i])) {
            this.i++;
        }
        if (!this.atSeparatorOrEnd()) {
            const end = this.tokenEnd(start);
            this.fail(
                start,
                end,
                this.q.slice(start, end).includes("*")
                    ? "Names and values have no wildcards, they are compared exactly"
                    : "Unquoted text can only have letters, digits and '_': put it in double quotes",
            );
        }
        return this.text(start);
    }

    private number(): Text {
        const start = this.i;
        while (this.q[this.i] >= "0" && this.q[this.i] <= "9") {
            this.i++;
        }
        if (this.q[this.i] === "=") {
            this.fail(this.i, this.tokenEnd(this.i + 1), "A property can have only one value");
        }
        if (!this.atSeparatorOrEnd()) {
            this.fail(
                start,
                this.tokenEnd(start),
                "A value that starts with a digit is a number: put text in double quotes",
            );
        }
        return this.text(start);
    }

    private text(start: number): Text {
        return { value: this.q.slice(start, this.i), start, end: this.i };
    }

    private quoted(): Text {
        const start = this.i++;
        let value = "";
        for (;;) {
            if (this.i >= this.q.length) {
                this.fail(start, this.q.length, "Missing closing '\"'");
            }
            const c = this.q[this.i];
            if (c === '"') {
                this.i++;
                if (!this.atSeparatorOrEnd()) {
                    this.checkInnerQuotes(start);
                }
                return { value, start, end: this.i };
            }
            if (c === "\\") {
                const next = this.q[this.i + 1];
                if (next !== '"' && next !== "\\") {
                    this.fail(this.i, Math.min(this.i + 2, this.q.length), 'Only \\" and \\\\ can be escaped');
                }
                value += next;
                this.i += 2;
            } else {
                value += c;
                this.i++;
            }
        }
    }

    /**
     * Fails with the escaped text if the quoted text at `start`, which ended
     * at a '"' with more text after it, seems meant to go on to a later '"',
     * as in Name="a"b"". That '"' is the last one before the next '='
     * that a separator or the end follows.
     */
    private checkInnerQuotes(start: number): void {
        const nextEquals = this.q.indexOf("=", this.i);
        const limit = nextEquals < 0 ? this.q.length : nextEquals;
        let end = -1;
        for (let k = this.i; k < limit; k++) {
            if (this.q[k] === '"' && (k + 1 >= this.q.length || SEPARATORS.includes(this.q[k + 1]))) {
                end = k + 1;
            }
        }
        if (end < 0) {
            return;
        }
        let escaped = "";
        for (let k = start + 1; k < end - 1; k++) {
            if (this.q[k] === "\\" && (this.q[k + 1] === '"' || this.q[k + 1] === "\\")) {
                escaped += this.q[k] + this.q[++k];
            } else {
                escaped += this.q[k] === '"' ? '\\"' : this.q[k];
            }
        }
        this.fail(start, end, `Write a '"' inside double quotes as \\": "${escaped}"`);
    }

    private checkAttribute(name: Text, value: Text): void {
        if (name.value.toLowerCase() === "hasstate" && !["true", "false", "1", "0"].includes(value.value)) {
            this.problems.push({
                start: value.start,
                end: value.end,
                message: `HasState is true or false: the agent takes '${value.value}' as false`,
            });
        }
    }
}
