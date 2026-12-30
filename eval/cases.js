// Manually labelled reference plans. Keep expected routes independent of route().
const names = {
  turbo: "doubao-turbo",
  flash: "deepseek-v4-flash",
  code: "doubao-code",
  lead: "gpt-6.2-sol",
};
const step = (kind, level, goal, accept, expected, pair) => ({
  task: { kind, level, goal, accept },
  expected: { default: names[expected], pair },
});

export const cases = [
  {
    prompt: "修复 README 的安装命令并检查文档链接",
    steps: [
      step(
        "code",
        1,
        "校对安装命令",
        "与清单中的脚本名称一致",
        "turbo",
        "gpt-6.1-terra",
      ),
      step(
        "terminal",
        1,
        "检查站内链接",
        "所有目标文件均存在",
        "turbo",
        "gpt-6.1-terra",
      ),
    ],
  },
  {
    prompt: "用户列表支持多字段排序，空值放末尾",
    steps: [
      step(
        "code",
        2,
        "定义排序字段白名单",
        "拒绝不支持的字段",
        "turbo",
        "gpt-6.1-terra",
      ),
      step(
        "code",
        3,
        "实现稳定排序",
        "并列时保持顺序，空值始终在末尾",
        "flash",
        "gpt-6.1-terra",
      ),
      step(
        "terminal",
        2,
        "运行排序回归",
        "升降序和空值样例都通过",
        "turbo",
        "gpt-6.1-terra",
      ),
    ],
    revise: 1,
  },
  {
    prompt: "定位 CI 依赖缓存污染并修正恢复策略",
    steps: [
      step(
        "terminal",
        2,
        "对比两次构建日志",
        "列出错误命中的缓存键",
        "turbo",
        "gpt-6.1-terra",
      ),
      step(
        "code",
        2,
        "缓存键加入锁文件散列",
        "锁文件变化时缓存键变化",
        "turbo",
        "gpt-6.1-terra",
      ),
      step(
        "terminal",
        3,
        "验证跨平台矩阵构建",
        "不同平台间不复用依赖",
        "code",
        "gpt-6.1-terra",
      ),
    ],
  },
  {
    prompt: "支付回调支持幂等，验证并发重复通知",
    steps: [
      step(
        "terminal",
        3,
        "复现并发回调",
        "验证原有重复入账条件",
        "code",
        "gpt-6.1-terra",
      ),
      step(
        "code",
        4,
        "增加幂等事务",
        "同一流水只能入账一次",
        "code",
        "gpt-6.1-terra",
      ),
      step(
        "terminal",
        4,
        "并发压测与故障注入",
        "总额守恒且无重复流水",
        "lead",
        "gpt-6.3-astra",
      ),
    ],
    revise: 1,
  },
  {
    prompt: "验证多副本数据库发生分区后的恢复一致性",
    steps: [
      step(
        "code",
        5,
        "设计跨副本一致性校验器",
        "识别读到旧值的反例",
        "lead",
        "gpt-6.3-astra",
      ),
      step(
        "terminal",
        5,
        "多节点分区及恢复演练",
        "记录异常和恢复后的完整历史",
        "lead",
        "gpt-6.3-astra",
      ),
    ],
  },
];
