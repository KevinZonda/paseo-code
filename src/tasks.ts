import type {
  PaseoAgentBackgroundWorkItem,
  PaseoAgentQueueItem,
} from "@getpaseo/client";
import type { FeatureContext } from "./feature.ts";
import type { Agent } from "./model.ts";
import { ChoicePickerComponent } from "./kimi.ts";
import { tr } from "./locale.ts";
import { clip, flat, name } from "./view.ts";

interface Item {
  label: string;
  description?: string;
  danger?: boolean;
  select?: () => void | Promise<void>;
}

// Capture item identities in callbacks: a queue index may change while its menu is open.
function menu(
  ctx: FeatureContext,
  title: string,
  items: Item[],
  notice?: string,
  searchable = false,
) {
  if (!ctx.current()) return;
  let consumed = false;
  ctx.show(
    new ChoicePickerComponent({
      title: flat(title),
      notice: notice && flat(notice),
      hint: items.some((item) => item.select)
        ? undefined
        : tr("↑↓ 浏览 · Enter / Esc 关闭", "↑↓ Browse · Enter / Esc Close"),
      searchable,
      spaceSelect: false,
      pageSize: Math.max(
        2,
        Math.min(8, Math.floor((ctx.terminal.rows - 11) / 2)),
      ),
      options: items.map(({ label, description, danger }, index) => ({
        value: String(index),
        label: flat(label),
        description: description && flat(description),
        tone: danger ? "danger" : undefined,
      })),
      onSelect: (value) => {
        if (consumed || !ctx.current()) return;
        consumed = true;
        const item = items[Number(value)];
        ctx.show();
        Promise.resolve(item?.select?.()).catch((error) => {
          if (ctx.current()) ctx.error(error);
        });
      },
      onCancel: () => {
        consumed = true;
        if (ctx.current()) ctx.show();
      },
    }),
  );
}

interface Samples {
  jobs: PaseoAgentBackgroundWorkItem[];
  messages: PaseoAgentQueueItem[];
}
const samples = new WeakMap<Agent, Samples>();
function demo(agent: Agent) {
  let data = samples.get(agent);
  if (!data) {
    const now = new Date().toISOString();
    data = {
      jobs: [
        {
          id: "demo-test",
          kind: "shell",
          description: tr("演示测试任务", "Demo test run"),
          command: "npm test",
          startedAt: now,
          canStop: true,
          stopToken: "demo",
        },
      ],
      messages: [
        tr("总结测试结果", "Summarize the tests"),
        tr("列出后续工作", "List next steps"),
      ].map((text, i) => ({
        id: String(i + 1),
        seq: i + 1,
        text,
        held: true,
        state: "queued",
        sender: { kind: "user" },
        enqueuedAt: now,
      })),
    };
    samples.set(agent, data);
  }
  return data;
}

function time(value: string) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toLocaleString() : flat(value);
}

async function jobs(ctx: FeatureContext, agent: Agent) {
  const work = ctx.host.sdk?.agents.ref(agent.id).backgroundWork;
  if (!work && ctx.host.state() !== "demo")
    throw Error(tr("主机不支持后台任务", "Background work unsupported"));
  const rows = work ? await work.list() : demo(agent).jobs;
  if (!ctx.current()) return;
  if (!rows.length)
    return ctx.notify(tr("没有后台任务", "No background tasks"));
  const items = rows.map((item) => {
    const label = item.description || item.command || item.id;
    const stop: Item = {
      label: tr("确认停止任务", "Confirm stop"),
      danger: true,
      select: async () => {
        if (work) await work.stop(item);
        else demo(agent).jobs = rows.filter((row) => row !== item);
        if (ctx.current()) ctx.notify(tr("任务已停止", "Task stopped"));
      },
    };
    const canStop = item.canStop && item.stopToken;
    const back = {
      label: tr("返回任务列表", "Back to tasks"),
      select: () => jobs(ctx, agent),
    };
    return {
      label,
      description: item.kind + " · " + time(item.startedAt),
      select: () =>
        menu(
          ctx,
          tr("任务详情", "Task details"),
          canStop ? [back, stop] : [back],
          [
            item.id,
            clip(flat(item.command || label), 200),
            !canStop &&
              tr("主机不支持停止此任务", "This task cannot be stopped"),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
    };
  });
  menu(
    ctx,
    tr("后台任务", "Background tasks") + " · " + rows.length,
    items,
    undefined,
    true,
  );
}

function miss(reason: "not_found" | "already_dispatching") {
  return reason === "not_found"
    ? tr("消息已离开队列", "Message no longer in queue")
    : tr("消息正在发送，无法更改", "Message already dispatching");
}

async function queue(ctx: FeatureContext, agent: Agent) {
  const remote = ctx.host.sdk?.agents.ref(agent.id).queue;
  if (!remote && ctx.host.state() !== "demo")
    throw Error(tr("主机不支持消息队列", "Message queue unsupported"));
  const rows = remote
    ? (await remote.list()).items.toSorted((a, b) => a.seq - b.seq)
    : demo(agent).messages;
  if (!ctx.current()) return;
  if (!rows.length) return ctx.notify(tr("消息队列为空", "Queue is empty"));
  let queued = 0;
  const items = rows.map((row) => {
    const dispatching = row.state === "dispatching";
    const label = clip(flat(row.text) || tr("[附件]", "[Attachment]"), 150);
    const state = dispatching
      ? tr("发送中", "Sending")
      : row.held
        ? tr("暂停", "Held")
        : tr("排队中", "Queued");
    const description = [
      state,
      time(row.enqueuedAt),
      row.attachments?.length &&
        tr("附件 ", "Attachments ") + row.attachments.length,
      row.providerSwitch?.provider,
      row.providerSwitch?.model,
    ]
      .filter(Boolean)
      .join(" · ");
    const back = {
      label: tr("返回队列", "Back to queue"),
      select: () => queue(ctx, agent),
    };
    // Paseo's promotion is FIFO. Only ask to steer, never interrupt a running turn.
    if (!dispatching) ++queued;
    const promote = {
      label: tr("提前发送", "Promote") + " · " + queued,
      description: tr(
        "包含排在此消息前的所有待发消息",
        "Includes every queued message before this one",
      ),
      select: async () => {
        if (remote) {
          const result = await remote.promote(row.id, "steer");
          if (!result.promoted) throw Error(miss(result.reason));
        } else {
          const prefix = rows.filter((m) => m.seq <= row.seq);
          await ctx.host.send(
            agent.id,
            prefix.map((m) => m.text).join("\n"),
            [],
            "steer",
          );
          demo(agent).messages = rows.filter((m) => m.seq > row.seq);
        }
        if (ctx.current())
          ctx.notify(tr("已请求提前发送", "Promotion requested"));
      },
    };
    const withdraw = {
      label: tr("撤回这条消息", "Withdraw this message"),
      danger: true,
      select: async () => {
        if (remote) {
          const result = await remote.withdraw(row.id);
          if (!result.withdrawn) throw Error(miss(result.reason));
        } else demo(agent).messages = rows.filter((m) => m !== row);
        if (ctx.current()) ctx.notify(tr("已撤回", "Message withdrawn"));
      },
    };
    return {
      label,
      description,
      select: () =>
        menu(
          ctx,
          tr("队列消息", "Queued message"),
          dispatching ? [back] : [back, promote, withdraw],
          label + " · " + description,
        ),
    };
  });
  menu(
    ctx,
    tr("消息队列", "Message queue") + " · " + rows.length,
    items,
    undefined,
    true,
  );
}

function details(
  entries: [string, string | number | undefined | null][],
): Item[] {
  return entries.flatMap(([label, value]) =>
    value == null || value === ""
      ? []
      : [{ label, description: String(value) }],
  );
}

async function usage(ctx: FeatureContext, agent: Agent) {
  const u =
    agent.lastUsage ??
    (ctx.host.state() === "demo"
      ? {
          inputTokens: 1280,
          cachedInputTokens: 512,
          outputTokens: 320,
          contextWindowUsedTokens: 1600,
          contextWindowMaxTokens: 32000,
        }
      : undefined);
  const items = details([
    [tr("输入 Token", "Input tokens"), u?.inputTokens],
    [tr("缓存输入 Token", "Cached input tokens"), u?.cachedInputTokens],
    [tr("输出 Token", "Output tokens"), u?.outputTokens],
    [tr("上下文用量", "Context used"), u?.contextWindowUsedTokens],
    [tr("上下文上限", "Context limit"), u?.contextWindowMaxTokens],
    [tr("费用 (USD)", "Cost (USD)"), u?.totalCostUsd],
  ]);
  for (const metric of agent.sessionMetrics ?? [])
    items.push({ label: metric.label, description: metric.value });
  if (ctx.host.daemon) {
    // Only request this session's usage sources; never enumerate other accounts.
    try {
      const { reports } = await ctx.host.daemon.listUsageReports({
        agentId: agent.id,
      });
      for (const { sourceLabel, report } of reports) {
        if (report.status !== "available") {
          items.push({
            label: sourceLabel,
            description: tr("暂无额度信息", "No quota available"),
          });
          continue;
        }
        for (const window of report.windows) {
          const left =
            window.remainingPct ??
            (window.usedPct == null ? null : 100 - window.usedPct);
          const quota =
            left == null ? "" : left.toFixed(1) + tr("% 剩余", "% remaining");
          const reset = window.resetsAt
            ? tr("重置 ", "Reset ") + time(window.resetsAt)
            : "";
          items.push({
            label: sourceLabel + " · " + window.label,
            description: [quota, reset].filter(Boolean).join(" · "),
          });
        }
        for (const balance of report.balances ?? []) {
          const amount =
            balance.remaining != null
              ? tr("剩余 ", "Remaining ") + balance.remaining
              : balance.used != null
                ? tr("已用 ", "Used ") + balance.used
                : null;
          if (amount)
            items.push({
              label: sourceLabel + " · " + balance.label,
              description: amount + " " + balance.unit,
            });
        }
      }
    } catch {
      items.push({ label: tr("额度信息不可用", "Quota unavailable") });
    }
  }
  if (!items.length)
    items.push({ label: tr("暂无用量数据", "No usage reported yet") });
  menu(ctx, tr("最近用量与额度", "Latest usage and quota"), items, name(agent));
}

export async function tasks(ctx: FeatureContext, cmd: string, arg: string) {
  const agent = ctx.agent;
  if (!agent) throw Error(tr("请先选择会话", "Select a session first"));
  if (!ctx.current()) return;
  const offline = ctx.host.state() === "demo";
  switch (cmd) {
    case "/tasks":
      return jobs(ctx, agent);
    case "/queue":
      return queue(ctx, agent);
    case "/usage":
      return usage(ctx, agent);
    case "/status":
      return menu(
        ctx,
        tr("会话状态", "Session status"),
        details([
          [tr("标题", "Title"), name(agent)],
          ["ID", agent.id],
          [tr("工作目录", "Directory"), agent.cwd],
          [tr("状态", "Status"), ctx.host.state() + " · " + agent.status],
          [
            tr("模型", "Model"),
            [agent.provider, agent.model].filter(Boolean).join("/"),
          ],
          [tr("模式", "Mode"), agent.currentModeId],
          [
            tr("思考强度", "Effort"),
            agent.effectiveThinkingOptionId ?? agent.thinkingOptionId,
          ],
          [tr("待审批", "Pending approvals"), agent.pendingPermissions.length],
          [
            tr("后台任务", "Background tasks"),
            offline ? demo(agent).jobs.length : agent.backgroundWork?.count,
          ],
          [tr("更新时间", "Updated"), time(agent.updatedAt)],
        ]),
      );
    case "/title": {
      const title = flat(arg).trim();
      if (!title) return ctx.notify(name(agent));
      if (title.length > 200)
        throw Error(tr("标题最多 200 个字符", "Use at most 200 characters"));
      if (ctx.host.daemon)
        await ctx.host.daemon.updateAgent(agent.id, { name: title });
      else if (offline) agent.title = title;
      else throw Error(tr("主机不支持重命名", "Rename unsupported"));
      if (ctx.current()) {
        ctx.refresh();
        ctx.notify(tr("已重命名 · ", "Renamed · ") + title);
      }
    }
  }
}
