# 选型与交付计划

1. [Codex SDK](https://github.com/openai/codex/tree/main/sdk/typescript) 通过 app-server 和 JSON-RPC 恢复线程。这里需要每个步骤独立配置供应商、预算与工具，所以选 [Pi Agent Core](https://www.npmjs.com/package/@earendil-works/pi-agent-core)，应用控制线程和路由，Pi 管多轮和工具协议。先测固定分配、预算与失败行为。
2. [SWE-bench 原始榜单](https://github.com/SWE-bench/swe-bench.github.io/blob/master/data/leaderboards.json) 的 Verified 记录中，TRAE + Doubao-Seed-Code 为 78.8（2025-09-28，checked=false），mini-SWE-agent + DeepSeek V3.2 Reasoner 为 60（2025-12-01，checked=true）。模型、脚手架和推理模式都影响结果。 [Terminal-Bench](https://github.com/laude-institute/terminal-bench) 测试真实终端任务，单独用于构建、环境、命令行任务。当前无法访问 tbench.ai 榜单，没有核实目标别名对应的双榜分数。初始档位仅为可编辑策略假设。建议按实际端点和相同 harness 校准，记录来源，避免跨榜直接排名。
3. 每轮规划生成有序小任务和验收条件。按任务领域和难度先过滤，再按相对成本排序。无合格执行者时交主模型。串行共享目录，避免写冲突。只传近期摘要，限制轮数和工具输出。同任务保留 Pi 会话和前缀，复核退回原会话一次。缓存以供应商报告为准。
4. 用兼容接口测试桩、隔离终端、浏览器测试验证路由和会话操作。最后打包并在新目录安装检查。
