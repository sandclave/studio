# 编写循环

来写一个项目助手。它能回答问题，在本地处理 `/help`，还可以按需读取 README。在 Studio 中新建**文本助手**草稿，打开**循环**。每一步都用新示例替换整个入口文件。两次测试都使用模拟回复，无需 API 密钥。

## 自己处理一条命令

先创建一个回答函数。`run` 负责收发消息，处理函数决定何时调用 `answer(msg)`。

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

要支持追问，请导入 [`assistant`](standard-loops.md#assistant)，只需将声明改成 `const answer = assistant({ history: 12 });`，授予记忆权限并配置对话存储。处理函数保持原样。成功的回答会写入历史，本地处理的 `/help` 不会。

**语义辅助**默认开启。试着把 `msg.text` 写成 `msg.txt`，然后查看**问题**中的类型提示并改回原文。Studio 在本地检查当前文件。运行时的**验证**会另外检查脚本能否编译。

将下面的内容粘贴到**模拟场景**，点击**测试草稿**。在**结果**中应看到两条回复和一次 `llm.chat`。将测试中的 `/help` 改成 `/other` 再运行一次。多出来的模型调用会导致断言失败。

```yaml
messages:
  - text: /help
  - text: What is this project?
llm:
  - text: A release tracker.
expect: ["Ask about the project.", "A release tracker."]
expect_ops_exact: [llm.chat]
```

## 回答问题

每条非空文本都交给模型时，可以简化为下面的循环。

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

function loop() {
  run(chat());
}
```

[`chat`](standard-loops.md#chat) 创建一个函数，每次回答一条消息。模型会看到智能体指令和当前问题。每收到一条非空用户文本，`run` 就调用一次该函数。

## 只在一个分支里开放文件读取

在 `loop()` 外注册一次读取工具。只有 `/docs` 问题才会把工具提供给模型。模型可以选择 `app` 中的文件路径，工作区和字节上限由工具固定。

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

换用下面的场景。发行代号只出现在模拟文件中。第二次调用模型时，它才能根据读取结果作答。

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

`maxToolCalls: 1` 允许一次工具调用。模型仍能收到结果并写出答案。实际测试时，选择支持工具的模型，授予 `llm.chat`、`tools` 和 `files`，并允许智能体访问 `app` 中的文件。如果限制了 `skills`，请包含 `files_read`。

## 继续修改这个循环

要处理其他事件，可用 [`run({ text: answer, shellResult })`](standard-loops.md#run)。要自行决定何时发出回复，在自己的收件循环里调用 `answer(msg)`。下面关闭了自动记录，仅在发送调用成功返回后保存对话。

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

若要自行构建模型输入，可将消息数组传给 [`turn`](composable-helpers.md#turn)。执行前预览计划可用 [`plan`](composable-helpers.md#plan)，而 [`agent`](standard-loops.md#agent) 会规划并执行。记忆范围见 [`remember`](composable-helpers.md#remember)。
