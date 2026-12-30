# Orchestra

本地单用户编程工作台，基于 Pi Agent Core 和 Node.js。中文 Web GUI 包含流式进度、命令与结果、任务分配理由、按模型统计、停止、搜索、改名、置顶、旁聊和任意轮次分叉。旁聊独立回答，分叉复制会话快照，所有主线程共用一个项目目录。每次允许一个主任务和一个旁聊并行。

## 运行

Linux 或 macOS，Node.js ≥22.19。源码运行：

```sh
npm ci
npm start
```

从发布包安装（需要 npm 仓库网络）：

```sh
npm install --prefix ./orchestra-app ./orchestra-local-0.1.0.tgz
./orchestra-app/node_modules/.bin/orchestra
```

在本机打开 http://127.0.0.1:4317 。请使用该 IP，服务校验 Host 和 Origin。可通过 PORT 调整端口。初次启动为演示，固定三步只展示调度，不产生费用。状态默认保存在 ~/.orchestra/state.json。每个项目指定独立的 ORCHESTRA_HOME，勿让多个服务同时写同一份状态。

## 真实模型与工作目录

在启动进程的环境中安全设置密钥。界面只显示是否配置，不接收密钥。支持以下后端：

|服务|密钥|协议|
|---|---|---|
|openai|OPENAI_API_KEY|Responses|
|deepseek|DEEPSEEK_API_KEY|Chat Completions|
|ark|ARK_API_KEY|北京区火山方舟 Chat Completions|
|gateway|ORCHESTRA_KEY|ORCHESTRA_URL 指定可信的 API 基地址，默认 Chat Completions，可设 ORCHESTRA_API=responses|

在「模型与预算」中替换示例 ID 为账户实际支持的模型或推理接入点。gpt-6.2-sol、doubao-code 等是占位配置，不保证存在。选择具备强推理、工具调用、流式和 JSON 指令遵循能力的主模型。为便宜模型勾选执行权限。关闭演示并保存，下一轮生效。示例档位和相对成本需要按业务校准。无密钥的执行模型自动跳过，已配置但请求失败会中止。仅主模型可用时所有任务都会落在主模型，可能增加费用。

默认不开终端，仅提供文本方案。开启自动读写请先准备**可丢弃、无凭据、无敏感数据的项目副本**和本地 Docker，然后用以下方式启动：

```sh
docker pull node:22-alpine
ORCHESTRA_DIR=/absolute/path/to/disposable-project \
ORCHESTRA_HOME="$HOME/.orchestra-project" npm start
```

ORCHESTRA_IMAGE 可换为预装项目工具和依赖并提供 sh 的可信镜像。每条命令在新容器中运行，项目挂载于 /repo，当前 UID/GID，禁网，45 秒超时，容器根文件系统只读，/tmp 临时可写。规划和复核只读项目，执行者自动读写整个挂载目录，**无需逐条确认**。不要挂载密钥、套接字或重要 Git 数据。模型可读取文件并通过工具结果向供应商发送内容。停止、分叉和删除对话都不会回滚文件。请检查改动再合入。会话和命令输出明文保存在本机，服务无多用户认证，请勿对外暴露。

## 调度与限制

- 主模型规划 1–6 个有序步骤，给出领域、难度与验收条件。按对应能力达标且相对成本最低分配，平局优先高能力。可选 SWE / TB 分数以 25、45、60、80 为切点映射至 1–5 级。此为可调策略的初始假设，参见 [调研](RESEARCH.md)。
- 每步独立 Pi 会话，末轮主模型复核，可要求其中一步在原会话修订一次。工具回合和修订保持原模型、会话 ID 和消息前缀。供应商决定缓存是否命中。会话重启后保留历史，不自动恢复中断任务。
- 规划仅带最近四轮截断摘要，执行只带当前需求、步骤和前序摘要。工具结果最多保留末尾 3000 字符。每个 Pi 会话最多 12 次生成，按日志限制工具调用。每轮预算包含缓存读取，按返回用量在请求间检查，缺失时粗估。单次请求仍可能超额，不能替代供应商账单限额。
- 不同线程共享文件，不并行执行写任务。复杂任务若复核仍未通过会保留失败原因与执行记录。

## 验证与构建

```sh
docker pull node:22-alpine
npm test
# 可选，需 Python playwright 和 /usr/bin/chromium
python tests/gui.py
npm run build
```

测试用本地 SSE 服务模拟 Chat Completions，真实运行 Pi、Docker 与浏览器。没有使用真实付费模型，也未测量生产环境节省比例。构建输出为带 npm-shrinkwrap.json 的 npm 安装包。
