# 支付通知并发去重

每次调用 createHandler(charge) 创建独立的 Map，工厂同步检查 charge 是否为函数。返回的异步 handle 在访问 Map 前验证 key 是非空字符串、payload 是字符串，非法参数以 TypeError 拒绝。允许空 payload，按原字符串精确比较。

1. 首次请求同步登记 key、payload 和共享 Promise。通过 Promise.resolve().then(() => charge(key, payload)) 延后执行，确保登记先于扣款，并让同步异常与异步拒绝走同一条路径。
2. 已登记的 key 若 payload 相同，返回共享操作的结果。若不同，拒绝带有 code = "CONFLICT" 的 Error，保留原记录。不同 key 独立执行。
3. 成功时保留记录至处理器失效。失败时在共享 Promise 的拒绝处理器中先删除对应记录，再原样抛出错误。等待者不各自清理，避免误删后续重试。失败后同一 key 可重新登记。

去重仅在同一处理器实例存活期间有效。成功记录会随唯一 key 增长。若扣款已发生但 charge 报错，单进程内存无法保证外部扣款只发生一次。
