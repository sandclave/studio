# Write a loop

Build a project assistant that answers questions, handles `/help` locally and reads a README on request. In Studio, open a **Text assistant** draft and select **Loop**. Replace the entry file at each step. You can run both tests with simulated replies and no API key.

## Answer one command yourself

Create an answer function once. `run` reads messages and sends the reply. Your handler decides when to call `answer(msg)`.

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

const answer = chat();

function loop() {
  run(msg => {
    if (msg.text === "/help") return "Ask about the project.";
    return answer(msg);
  });
}
```

For follow-ups, import [`assistant`](standard-loops.md#assistant) and change just the declaration to `const answer = assistant({ history: 12 });`. Grant memory access and configure a dialogue store. Keep the same handler. Each successful answer goes into history, while the local `/help` branch bypasses it.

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
import { run, chat } from "sandclave:loops/v2";

function loop() {
  run(chat());
}
```

[`chat`](standard-loops.md#chat) creates a function that answers one message at a time. The model gets the agent’s instructions and the current question. `run` calls that function for each nonblank user message.

## Let one branch read a file

Register the reader once, outside `loop()`. Offer it only on `/docs` questions. The model chooses the path within `app`. The handler fixes the workspace and byte limit.

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

const reader = tool.set([
  tool.builtin("files.read", { fixed: { workspace: "app", max_bytes: 2048 } }),
]);

const answer = chat({
  tools: msg => msg.text.startsWith("/docs ") ? reader : [],
  maxToolCalls: 1,
});

function loop() {
  run(msg => {
    if (msg.text === "/help") return "Use /docs to ask about a file.";
    return answer(msg);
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

For more event types use [`run({ text: answer, shellResult })`](standard-loops.md#run). To decide when to send, call `answer(msg)` inside your own inbox. With automatic writes off, this example saves only replies whose send returned successfully.

```ts
// af-prelude-version: 2
import { assistant, isText, remember } from "sandclave:loops/v2";

const answer = assistant({ history: 12, remember: false });

function loop() {
  while (true) {
    const msg = session.inbox();
    if (!isText(msg)) {
      session.skip("expected_text");
      continue;
    }
    const result = answer(msg);
    if (!result.ok) {
      session.skip(result.reason);
      continue;
    }
    session.send(result.text);
    remember(msg, result.text);
  }
}
```

For full control over the model input, use [`turn`](composable-helpers.md#turn) with a message array. For a preview before taking action, [`plan`](composable-helpers.md#plan) returns a plan. The [`agent`](standard-loops.md#agent) behavior plans and executes. See [`remember`](composable-helpers.md#remember) for the memory scope.
