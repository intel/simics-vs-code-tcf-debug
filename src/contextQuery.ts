/*
 * Checks TCF context queries as the user types them, so that mistakes are
 * shown before the agent gets the query. The grammar is the one of the
 * Context Query service; where the agent's parser (tcf/services/contextquery.c)
 * is more lenient than the grammar, for example names that start with a
 * digit, the agent's parser is followed. The Simics agent's IDList attribute
 * and its HasState comparison are checked too.
 */

/** A wrong part of a context query, as offsets into the checked text. */
export interface ContextQueryProblem {
    start: number;
    end: number;
    message: string;
}

/** A name or value of a query and where it is: `offsets` has the offset of each character of `value`. */
interface Text {
    value: string;
    quoted: boolean;
    start: number;
    end: number;
    offsets: number[];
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
    /** True if the context can run and be stopped (HasState). */
    hasState?: boolean;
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

/** The attributes offered without an agent that lists them: RunControl context properties and Simics IDList. */
export const DEFAULT_QUERY_ATTRIBUTES = ["ID", "ParentID", "ProcessID", "Name", "HasState", "IDList"];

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
            };
        });
}

/**
 * Describes `result` in one line. For a symbol file it also tells which of
 * the selected contexts get the file, see ContextQueryMatch.ownMemoryMap.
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
    if (added === 0) {
        return `${selects}, but none has a memory map of its own, so the symbol file is added to none`;
    }
    const which =
        added === n
            ? n === 1
                ? "it"
                : "all of them"
            : added === 1
              ? "the one with a memory map of its own"
              : `the ${added} with a memory map of their own`;
    return `${selects}; the symbol file is added to ${which}`;
}

/** True if `result` is worth a warning: the query selects nothing, or no context gets the symbol file. */
export function contextQueryResultIsEmpty(result: ContextQueryResult, symbolFile = false): boolean {
    return result.matches.length === 0 || (symbolFile && result.matches.every((m) => m.ownMemoryMap === false));
}

/** Where a completion goes in a context query. */
export interface ContextQueryCompletionPoint {
    /**
     * A part's first name (a wildcard, a context name or an attribute), an
     * attribute after ',', an attribute's value, or an ID in an IDList value.
     */
    kind: "part" | "attribute" | "value" | "listedId";
    /** The offsets of the text a completion replaces. */
    start: number;
    end: number;
    /** The text before the cursor that completions must match, without quotes and escapes. */
    typed: string;
    /** The attribute of a value. */
    attribute?: string;
    /** True for the first ID of an IDList whose '[' is not typed yet, so completions add it. */
    opensList?: boolean;
    /** What completions add after an IDList's ID when the list is not closed yet: ']"' or ']'. */
    listEnd?: string;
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

/** The text of a name or value without quotes and escapes, and the offset in `raw` of each character. */
function unquote(raw: string): { value: string; offsets: number[] } {
    if (!raw.startsWith('"')) {
        return { value: raw, offsets: Array.from({ length: raw.length }, (_, k) => k) };
    }
    let value = "";
    const offsets: number[] = [];
    for (let k = 1; k < raw.length && raw[k] !== '"'; k++) {
        if (raw[k] === "\\" && k + 1 < raw.length) {
            k++;
        }
        value += raw[k];
        offsets.push(k);
    }
    return { value, offsets };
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
    let inQuotes = false;
    for (let i = first; i < cursor;) {
        const c = text[i];
        if (c === '"') {
            const end = quotedEnd(text, i);
            if (end > cursor || text[end - 1] !== '"' || end === i + 1) {
                inQuotes = true;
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
            attribute = unquote(text.slice(tokenStart, i)).value;
            tokenStart = i + 1;
            kind = "value";
        }
        i++;
    }
    const parentQuery = partStart === first ? "" : partStart - 1 === first ? "/" : text.slice(first, partStart - 1);
    const raw = text.slice(tokenStart, cursor);
    const { value: typed, offsets } = unquote(raw);
    const opensList = !typed.startsWith("[");
    if (attribute?.toLowerCase() === "idlist" && inQuotes && !(opensList && typed.includes(","))) {
        let from = opensList ? 0 : Math.max(typed.lastIndexOf(","), 0) + 1;
        while (typed[from] === " ") {
            from++;
        }
        // IDs can have brackets, so only a ']' right before the closing quote ends the list.
        let end = cursor;
        while (end < text.length && !',"'.includes(text[end])) {
            end++;
        }
        if (end > cursor && text[end - 1] === "]" && text[end] !== ",") {
            end--;
        }
        const start = from < typed.length ? tokenStart + offsets[from] : cursor;
        const listEnd = end === text.length ? ']"' : text[end] === '"' ? "]" : undefined;
        return {
            kind: "listedId",
            start,
            end,
            typed: typed.slice(from),
            attribute,
            ...(opensList && { opensList }),
            ...(listEnd && { listEnd }),
            parentQuery,
        };
    }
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
 * Returns the completions for `point` from `data`: those whose label starts
 * with the typed text first, then those that contain it, ignoring case.
 */
export function contextQueryCompletions(
    point: ContextQueryCompletionPoint,
    data: ContextQueryData,
): ContextQueryCompletion[] {
    const partIds = data.partContextIds && new Set(data.partContextIds);
    const partContexts = data.contexts.filter((c) => !partIds || partIds.has(c.id));
    const attributes = [...new Set(data.attributes.filter((a) => a !== "*"))].map((a) => ({
        label: `${a}=`,
        text: `${quoteQueryText(a)}=`,
        detail: "Attribute",
        continues: true,
    }));
    const ids = (contexts: QueryContext[]) =>
        contexts.map((c) => ({ label: c.id, text: quoteQueryText(c.id), detail: c.name }));
    // The Simics agent splits an IDList at ',' and ' ' and has no escapes.
    const listedIds = (prefix: string, suffix = "") =>
        data.contexts
            .filter((c) => c.hasState && !/[\s,"\\]/.test(c.id))
            .map((c) => ({ label: c.id, text: prefix + c.id + suffix, detail: c.name }));
    let items: ContextQueryCompletion[];
    switch (point.kind) {
        case "part":
            items = [
                { label: "*", text: "*", detail: "Any context" },
                { label: "**", text: "**", detail: "Any number of contexts, also none" },
                ...attributes,
                ...contextNames(partContexts),
            ];
            break;
        case "attribute":
            items = attributes;
            break;
        case "listedId":
            items = listedIds(point.opensList ? "[" : "", point.listEnd);
            break;
        case "value":
            switch (point.attribute?.toLowerCase()) {
                case "hasstate":
                    items = [
                        { label: "true", text: "true", detail: "Contexts that can run and be stopped" },
                        { label: "false", text: "false", detail: "Contexts that cannot" },
                    ];
                    break;
                case "id":
                    items = ids(partContexts);
                    break;
                case "parentid":
                case "processid":
                case "creatorid":
                    items = ids(data.contexts);
                    break;
                case "name":
                    items = contextNames(partContexts);
                    break;
                case "idlist":
                    items = [
                        { label: '"[...]"', text: '"[', detail: "Context IDs", continues: true },
                        ...listedIds('"[', ']"'),
                    ];
                    break;
                default:
                    items = [];
            }
            break;
    }
    const typed = point.typed.toLowerCase();
    const starting: ContextQueryCompletion[] = [];
    const containing: ContextQueryCompletion[] = [];
    for (const item of items) {
        const label = item.label.toLowerCase();
        if (item.label === point.typed && !item.continues) {
            continue;
        }
        if (label.startsWith(typed)) {
            starting.push(item);
        } else if (label.includes(typed)) {
            containing.push(item);
        }
    }
    return [...starting, ...containing];
}

/** The names of `contexts` as completions, each once, with the ID of the context that has it. */
function contextNames(contexts: QueryContext[]): ContextQueryCompletion[] {
    const byName = new Map<string, string[]>();
    for (const c of contexts) {
        if (c.name) {
            byName.set(c.name, [...(byName.get(c.name) ?? []), c.id]);
        }
    }
    return [...byName].map(([name, named]) => ({
        label: name,
        text: quoteQueryText(name),
        detail: named.length === 1 ? named[0] : `${named.length} contexts`,
    }));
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
        const value = this.value(name.value);
        if (this.q[this.i] === "=") {
            this.fail(this.i, this.tokenEnd(this.i + 1), "A property can have only one value");
        }
        this.checkAttribute(name, value);
    }

    private value(attribute: string): Text {
        const c = this.q[this.i];
        if (c >= "0" && c <= "9") {
            return this.number();
        }
        return c === '"' ? this.quoted(attribute) : this.symbol();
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
        return this.text(start, false);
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
        return this.text(start, false);
    }

    private text(start: number, quoted: boolean): Text {
        const offsets = Array.from({ length: this.i - start }, (_, k) => start + k);
        return { value: this.q.slice(start, this.i), quoted, start, end: this.i, offsets };
    }

    /** Reads quoted text; `attribute` is the property name when the text is its value. */
    private quoted(attribute?: string): Text {
        const start = this.i++;
        let value = "";
        const offsets: number[] = [];
        for (;;) {
            if (this.i >= this.q.length) {
                this.fail(start, this.q.length, "Missing closing '\"'");
            }
            const c = this.q[this.i];
            if (c === '"') {
                this.i++;
                if (!this.atSeparatorOrEnd()) {
                    this.checkInnerQuotes(start, attribute);
                }
                return { value, quoted: true, start, end: this.i, offsets };
            }
            if (c === "\\") {
                const next = this.q[this.i + 1];
                if (next !== '"' && next !== "\\") {
                    this.fail(this.i, Math.min(this.i + 2, this.q.length), 'Only \\" and \\\\ can be escaped');
                }
                offsets.push(this.i + 1);
                value += next;
                this.i += 2;
            } else {
                offsets.push(this.i);
                value += c;
                this.i++;
            }
        }
    }

    /**
     * Fails with the escaped text if the quoted text at `start`, which ended
     * at a '"' with more text after it, seems meant to go on to a later '"',
     * as in IDList="["a"]". That '"' is the last one before the next '='
     * that a separator or the end follows. An IDList gets its IDs without
     * quotes, as the Simics agent keeps escaped quotes in the IDs.
     */
    private checkInnerQuotes(start: number, attribute?: string): void {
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
        if (attribute?.toLowerCase() === "idlist") {
            const list = this.q.slice(start + 1, end - 1).replace(/\\?"/g, "");
            this.fail(start, end, `Write the context IDs of an IDList without quotes: "${list}"`);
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
        switch (name.value.toLowerCase()) {
            case "hasstate":
                if (!["true", "false", "1", "0"].includes(value.value)) {
                    this.problems.push({
                        start: value.start,
                        end: value.end,
                        message: `HasState is true or false: the agent takes '${value.value}' as false`,
                    });
                }
                break;
            case "idlist":
                this.checkIdList(value);
                break;
        }
    }

    /** Checks the list of the Simics IDList attribute, like the Simics agent parses it. */
    private checkIdList(value: Text): void {
        const v = value.value;
        if (v.length < 2 || v[0] !== "[" || v[v.length - 1] !== "]") {
            this.problems.push({
                start: value.start,
                end: value.end,
                message: 'IDList is a list of context IDs in brackets, in double quotes: "[id1, id2]"',
            });
            return;
        }
        const last = v.length - 1;
        const at = (from: number, to: number, message: string) =>
            this.problems.push({ start: value.offsets[from], end: value.offsets[to - 1] + 1, message });
        for (let i = 1; i < last;) {
            let start = i;
            while (start < last && v[start] === " ") {
                start++;
            }
            let end = start;
            while (end < last && v[end] !== ",") {
                end++;
            }
            let idEnd = end;
            while (idEnd > start && v[idEnd - 1] === " ") {
                idEnd--;
            }
            if (idEnd === start) {
                const sep = Math.min(end, last);
                at(sep, sep + 1, v[sep] === "," ? "Missing context ID before ','" : "Missing context ID");
            } else if (v.slice(start, idEnd).includes('"')) {
                at(start, idEnd, "Write the context IDs of an IDList without quotes");
            } else if (v.slice(start, idEnd).includes(" ")) {
                at(start, idEnd, "A context ID cannot have spaces");
            }
            if (end === last) {
                break;
            }
            i = end + 1;
            if (i === last) {
                at(end, end + 1, "Missing context ID after ','");
            }
        }
    }
}
