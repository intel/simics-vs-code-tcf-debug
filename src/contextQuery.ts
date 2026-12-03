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

    private quoted(): Text {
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
