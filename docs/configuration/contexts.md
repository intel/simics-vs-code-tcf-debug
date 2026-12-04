# Selecting contexts

A context is a part of the target that the agent debugs, such as a processor
core or, with OS awareness, a process or a thread.
[Symbol files](/configuration/symbol-files),
[path map rules](/configuration/path-mapping) and
[function breakpoints](/debugging/breakpoints#limit-a-function-breakpoint-to-selected-contexts)
apply to all contexts unless you select some of them. All three select
contexts in the same way.

## Ways to select contexts

- **All contexts** is the default.
- **Listed contexts** are given by their context IDs. Symbol files also take
  context names.
- A **context query** is a TCF context query. The agent finds the contexts
  that match it.

In `launch.json`, symbol files and path map rules have the attributes
`contexts` and `contextQuery` for this:

```json
{ "path": "build/app.elf", "contexts": ["board.mb.cpu0.core[0][0]"] },
{ "path": "build/driver.elf", "contextQuery": "**/HasState=true" }
```

Use one of them, not both. An entry with both is ignored, with an error in
the Debug Console. The older `context`, a single context, still works but is
deprecated; use `contexts` instead.

A function breakpoint has its contexts in its name, see
[Breakpoints](/debugging/breakpoints#limit-a-function-breakpoint-to-selected-contexts).

## Context queries

A context query is evaluated by the agent. Some examples:

| Query                      | Selects                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| `**/HasState=true`         | All contexts that can run and be stopped, for example all processors.       |
| `/server/**/HasState=true` | Such contexts below the top-level context named `server`.                   |
| `ID=cpu0`                  | The context with the ID `cpu0`.                                             |
| `ID=cpu0,HasState=true`    | The context with the ID `cpu0`, if it can run and be stopped.               |
| `ID="board.cpu[0]"`        | The context with the ID `board.cpu[0]`.                                     |
| `IDList="[cpu0, cpu1]"`    | The contexts `cpu0` and `cpu1`. Simics only.                                |

Names and values with other characters than letters, digits and `_`, such
as `.` and `[`, must be in double quotes. Inside them, write `"` as `\"` and
`\` as `\\`. Values are compared exactly, they
have no wildcards. `HasState` is `true` or `false`; the agent takes any
other value, such as `True`, as `false`. In `IDList`, the IDs have no
quotes, and the whole query matches nothing if one of the IDs does not
exist.

The syntax is described with the Context Query service in the
[TCF documentation](https://download.eclipse.org/tools/tcf/tcf-docs/).

The context picker and the launch configurations editor check a query as
you type it. When you stop typing for five seconds, or press Enter or leave
the box, the wrong parts are marked and the problems are listed below the
box. In the launch configurations editor, hover over a marked part to see
what is wrong with it. A query with problems is not saved.

While a session to the agent runs, the agent checks the query too, shortly
after you stop typing. A query it refuses is marked like the other
problems. The launch configurations editor shows how many contexts the
query selects below the box; open it to list their IDs and names. In the
context picker, the first item tells how many.

For a symbol file, they also tell which of the selected contexts get it.
The agent adds a symbol file only to contexts with a memory map of their
own, such as processors; threads use the memory map of their process. In
the list, these contexts come first and are marked "gets the symbol file".
A query that selects nothing, or no context that gets the symbol file, is
shown as a warning.

Both also suggest what to type next: `*` and `**`, the attributes the agent
compares, such as `HasState=` and `ID=`, the names of the contexts the part
can match, and values such as `true` and `false` for `HasState`, context IDs
for `ID` and the IDs in an `IDList`. Names and IDs that need double quotes
get them. An `IDList` suggests the IDs of the contexts that can run and be
stopped, without quotes around them. It adds the `"[` when you type an ID
without it, as in `IDList="cpu`, and the `]"` when the list is not closed
yet. Contexts come from a running session to the agent; without one,
only the wildcards and the attributes `ID`, `ParentID`, `ProcessID`, `Name`,
`HasState` and `IDList` are suggested.

- In the context picker, the suggestions are listed below the query. The
  first item uses the query as typed; select a suggestion to put it in the
  query.
- In the launch configurations editor, the suggestions show while you type,
  or with Ctrl+Space. Use the arrow keys and Enter or Tab to put one in the
  query, or Escape to close the list.

## The context picker

While debugging, the commands that need contexts open the same picker. This
is the picker for a new function breakpoint:

![The first step of the context picker](../images/context-picker.png){width=602}

It first offers:

- The current selection, when you edit something that has contexts or a
  query.
- **All contexts**.
- The context that is selected in the Call Stack view.
- **Pick Contexts...**, which shows a checklist of the contexts of the
  session that can run, such as its processor cores.
- **Context Query...**, which asks for a query.

The checklist and the query have a Back button to the first step.

In the checklist:

- Accepting with nothing checked selects all contexts.
- Checked contexts that are not in the current session stay listed, so they
  are not dropped by accident.
- For symbol files and path map rules, you can type a context that is not
  listed and check it: an ID or a name for symbol files, an ID for path map
  rules.

The [launch configurations editor](/configuration/launch-configurations#symbol-files-and-path-map-tables)
has a **Contexts** column with the same choices.
