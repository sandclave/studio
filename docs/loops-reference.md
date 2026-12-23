# Loop API

Look up the options, return values and failure modes of `sandclave:loops/v2`. For runnable examples, start with [Write a loop](loops.md). For direct calls such as `llm.chat` and `session.send`, see [Operations](ops-reference.md).

## Standard loops (`sandclave:loops/v2`)

Use named imports. [`run`](standard-loops.md#run) receives messages and delivers replies. [Behaviors](standard-loops.md) handle one message when called. [Helpers](composable-helpers.md) handle individual steps. Every callback runs synchronously. See the [type declarations](ts/standard_loops.d.ts).

### Chat and turn options

`turn(input, options?)` takes `LoopOptions`. The `chat`, `assistant` and `agent` factories accept the same settings and also let you supply `tools` and `model` as functions of the incoming message. Each selector runs once per message. The task agent uses the selected model for both planning and execution, with tools only for execution.

| `LoopOptions` field | Type | Default | Bounds / Notes |
| --- | --- | --- | --- |
| `model` | Configured name | Agent model | Nonblank string |
| `modelAttempts` | `number` | `1` | `1..3` attempts per model call if it throws. Tools are never replayed by this option. |
| `tools` | Names and/or `ToolSpec` entries | `[]` | Exactly one match per name in `tools.list()` |
| `maxToolRounds` | `number` | `3` | `1..8` |
| `maxToolCalls` | `number` | `8` | `1..32` |

- **Input** — A string adds the agent’s instructions. A `ChatMessage[]` supplies all context. Include the current question and match historical tool calls to results by ID. `turn` leaves the array unchanged and never executes historical calls.
- **Selection** — `tools` accepts `readonly (string | ToolSpec)[]`. A spec selects a tool by `function.name`. The runtime uses the visible schema and handler. [Register handlers](standard-tools.md#start-with-one-tool) separately. Empty names, malformed entries or duplicates throw.
- **Discovery** — Omit `tools` or pass `[]` to skip lookup. A nonempty selection adds one lookup per turn, even if [your code calls `tools.list()`](composable-helpers.md#filter-tools-per-message).
- **Limits** — A round can contain several sequential calls. `maxToolCalls` counts them across all rounds. The model may still write a final answer without tools. A serialized tool result may use up to 16 KiB of UTF-8 and all results together up to 64 KiB.

### Turn failures

A `TurnResult` always reports `rounds` and `calls`. Read `text` when `ok` is true and `reason` otherwise. Returning a failure from `run` triggers one generic reply. The wrapper never retries delivery. Invalid arguments and handler exceptions can still throw.

| `TurnFailure` reason | Meaning |
| --- | --- |
| `"tool_unavailable"` | Requested tool missing or duplicated in `tools.list()` |
| `"invalid_call"` | Model emitted a tool call outside the requested list or malformed arguments |
| `"tool_failed"` | `tools.run` failed, threw or returned an unusable result, including more than `16 KiB` for one result or `64 KiB` total |
| `"limit_reached"` | The model requested calls beyond `maxToolRounds` or `maxToolCalls` |
| `"model_failed"` | `llm.chat` failed |
| `"empty_response"` | Model returned no text and no tool calls |
| `"worker_failed"` | Supervisor could not obtain a valid worker reply |

## Callable behaviors

Create a behavior once and pass it to `run`, call it in a branch or invoke it from a [manual inbox](loops.md#adapt-the-same-loop). Each behavior returns a `TurnResult`. A router may also return plain text or a skip from the selected handler.

| Factory | Options | One invocation |
| --- | --- | --- |
| [`chat`](standard-loops.md#chat) | `BehaviorOptions` | One independent exchange |
| [`assistant`](standard-loops.md#assistant) | `AssistantOptions` | Read scoped history and answer, saving by default |
| [`agent`](standard-loops.md#agent) | `BehaviorOptions` | Plan and then execute |
| [`researcher`](standard-loops.md#researcher) | `count` (1–10, default 5) | Search, generate from snippets and append source links |
| [`reviewer`](standard-loops.md#reviewer) | `criteria`, `iterations` (1–3, default 1) | Generate and revise |
| [`supervisor`](standard-loops.md#supervisor) | `workers` (1–8), `timeoutSeconds` (1–60 per worker, default 10) | Request replies sequentially and synthesize |
| [`router`](standard-loops.md#router) | `routes`, `fallback`, optional `select` and `timeoutSeconds` | Match a local function or authorized worker |

### Conversation history

`AssistantOptions` adds `history` (1–100 turns, default 20), `context(msg, messages)`, `transform(msg, text)` and `remember` (default true). The assistant assembles instructions, dialogue and current input, applies context edits, then fits the messages to the token budget. The transformed reply must be nonblank. It is saved before delivery. With writes disabled, use [`remember`](composable-helpers.md#remember) at your chosen point. The partition uses the session, channel, sender, user and membership identifiers. Preserve these fields when adapting an input.

## Delivery and events

`run(handler)` handles nonblank user text. `run({ text, request, timer, cron, boot, shellResult, fallback })` lets one inbox serve multiple event types. [`dispatch(msg, handlers)`](composable-helpers.md#dispatch) handles one existing event and owns its reply. `text` returns a reply or [`skip(reason)`](standard-loops.md#skip). `request` returns the payload for a correlated agent reply. Other callbacks manage their own effects. A [named schedule](standard-loops.md#schedule) belongs in `timer`, including when the interval uses a cron expression.

```ts
// af-prelude-version: 2
import { assistant, run, skip } from "sandclave:loops/v2";

const answer = assistant({ history: 8 });

function loop() {
  run({
    text: msg => msg.text.startsWith("/mute") ? skip("muted") : answer(msg),
    request: req => ({ text: String(req.payload.text ?? "").trim() }),
  });
}
```

## Port an existing loop

Update Studio and Runtime together. The previous loop package is removed. Keep `// af-prelude-version: 2` and import individual functions from `sandclave:loops/v2`. You can leave a custom `session.inbox()` loop in place. Use the same scenarios before and after the change to compare replies, tool calls and saved history.

- Replace a text or event wrapper with `run`. A worker becomes `run({ request: handler })`.
- Create `const answer = assistant(options)` and use `run(answer)` for every question or `answer(msg)` for a single branch. Use the same pattern for `agent`, `researcher`, `supervisor`, `reviewer` and `router`.
- In a manual loop, choose either `dispatch(msg, answer)` or explicit delivery of `answer(msg)`. Calling both would process the message twice.
- Give each timer a distinct name. Register it once inside `loop()` and pass it to `timer`. For example, use `run({ timer: schedule("feed", 900, monitor({ query: "Sandclave releases" })) })`.
