# Write a loop

Build a project assistant that answers questions, handles `/help` locally and reads a README on request. In Studio, open a **Text assistant** draft and select **Loop**. Replace the entry file at each step. You can run both tests with simulated replies and no API key.

## Answer one command yourself

Let `onText` receive the message and send the reply you return. Handle `/help` locally and pass other questions to the model.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Ask about the project.";
    return loops.turn(msg.text);
  });
}
```

**`turn` handles one question**, including any tool exchanges. For follow-ups, configure a memory profile and grant memory access, then use `loops.respond(msg, { history: 12 })`. It reads and saves dialogue. In both cases `onText` sends your return value. Calling `session.send` too can send two replies. If you write your own `session.inbox()` loop, you own delivery and call `session.send` yourself.

**Semantic assist** is on by default. Try typing `msg.txt` in place of `msg.text` and check **Problems** for the correction. Restore the original before testing. Studio checks the active file locally. **Validate** also checks that the Runtime can compile the script.

Paste this into **Mock scenario**, then choose **Test draft**. Expect two replies and exactly one `llm.chat` in **Results**. Change `/help` to `/other` in the test and run it again. The extra model call breaks the assertion.

```yaml
messages:
  - text: /help
  - text: What is this project?
llm:
  - text: A release tracker.
expect: ["Ask about the project.", "A release tracker."]
expect_ops_exact: [llm.chat]
```

## Answer a question

If every nonblank question should go straight to the model, you can simplify the loop.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

`chat` waits for a question, asks the model and sends the answer. It repeats for every nonblank user message. The model gets the agent’s instructions and the current question. For follow-ups that depend on earlier answers, use [`loops.assistant`](standard-loops.md#loopsassistant).

## Let one branch read a file

Register the reader once, outside `loop()`. Offer it only on `/docs` questions. The model chooses the path within `app`. The handler fixes the workspace and byte limit.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const reader = tool.set([
  tool.builtin("files.read", { fixed: { workspace: "app", max_bytes: 2048 } }),
]);

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Use /docs to ask about a file.";
    if (msg.text.startsWith("/docs ")) {
      return loops.turn(msg.text, { tools: reader, maxToolCalls: 1 });
    }
    return loops.turn(msg.text);
  });
}
```

Replace the previous scenario. Only the simulated file contains the release name. The second model call can answer after it sees the read result.

```yaml
messages:
  - text: /help
  - text: What is this project?
  - text: /docs What is the release name in README.md?
llm:
  - match: What is this project?
    text: A release tracker.
  - match: Juniper
    text: The release is Juniper.
  - tool_calls:
      - id: read1
        name: files_read
        args: { path: README.md }
ops:
  files.read: '{"ok":true,"content":"Release name = Juniper","truncated":false}'
expect: ["Use /docs to ask about a file.", "A release tracker.", "The release is Juniper."]
expect_ops_exact: [llm.chat, tools.list, llm.chat, files.read, llm.chat]
```

`maxToolCalls: 1` allows one tool call. The model can still receive the result and write the answer. For a live test, choose a model with tool support, grant `llm.chat`, `tools` and `files`, and give the agent access to the file in `app`. Include `files_read` if you restrict `skills`.

## Adapt the same loop

| What should change? | For every message | Inside `onText` |
| --- | --- | --- |
| Answer independently | [`chat`](standard-loops.md#loopschat) | [`turn(msg.text)`](composable-helpers.md#loopsturn) |
| Include recent dialogue | [`assistant`](standard-loops.md#loopsassistant) | [`respond(msg)`](composable-helpers.md#loopsrespond) |
| Plan before acting | [`agent`](standard-loops.md#loopsagent) | [`execute(msg.text)`](composable-helpers.md#loopsexecute) |

Keep the same tool options when you switch columns. For a fixed set, pass the names from [`tool.set`](standard-tools.md#start-with-one-tool). To decide at run time, [filter `tools.list()`](composable-helpers.md#filter-tools-per-message). For timers or requests from another agent, switch to [`loops.events`](standard-loops.md#loopsevents).
