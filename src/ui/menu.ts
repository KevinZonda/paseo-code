import type { FeatureContext } from "../features/feature.ts";
import { ChoicePickerComponent } from "./kimi.ts";
import { flat } from "./view.ts";
import { tr } from "../core/locale.ts";
export interface Item {
  label: string;
  description?: string;
  danger?: boolean;
  select?: () => void | Promise<void>;
}

// Capture item identities in callbacks: a queue index may change while its menu is open.
export function menu(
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
        void (async () => item?.select?.())().catch((error) => {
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
