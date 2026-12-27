import { CrepeBuilder } from "@milkdown/crepe/builder";
import { topBar } from "@milkdown/crepe/feature/top-bar";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { table } from "@milkdown/crepe/feature/table";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { placeholder } from "@milkdown/crepe/feature/placeholder";
import { listenerConfigCtx } from "@milkdown/kit/plugin/listener";
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/top-bar.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "@milkdown/crepe/theme/frame.css";
const locale = {
  "common.confirm": "确认",
  "placeholder.text": "输入特性描述，或输入 / 插入内容",
  "format.bold": "加粗",
  "format.italic": "斜体",
  "format.strikethrough": "删除线",
  "format.inlineCode": "行内代码",
  "format.link": "链接",
  "block.paragraph": "正文",
  "block.heading1": "标题 1",
  "block.heading2": "标题 2",
  "block.heading3": "标题 3",
  "block.heading4": "标题 4",
  "block.heading5": "标题 5",
  "block.heading6": "标题 6",
  "block.quote": "引用",
  "block.divider": "分隔线",
  "block.bulletList": "无序列表",
  "block.orderedList": "有序列表",
  "block.taskList": "任务清单",
  "block.table": "表格",
  "block.codeBlock": "代码块",
  "slashMenu.textGroup": "文字",
  "slashMenu.listGroup": "列表",
  "slashMenu.advancedGroup": "更多",
  "slashMenu.text": "正文",
  "slashMenu.bulletList": "无序列表",
  "slashMenu.orderedList": "有序列表",
  "slashMenu.taskList": "任务清单",
  "slashMenu.codeBlock": "代码块",
  "blockHandle.add": "添加内容",
  "link.placeholder": "粘贴链接",
  "link.copy": "复制链接",
  "link.edit": "编辑链接",
  "link.remove": "移除链接",
  "table.addRow": "增加行",
  "table.addColumn": "增加列",
  "table.deleteRow": "删除行",
  "table.deleteColumn": "删除列",
  "table.alignLeft": "左对齐",
  "table.alignCenter": "居中",
  "table.alignRight": "右对齐",
};

// Use the built-in document tools only. Keep raw HTML, media, uploads and
// external preview services out of the editable DOM.
export async function mountDocument(
  root: HTMLElement,
  initial: string,
  update: (text: string) => void,
) {
  const editor = new CrepeBuilder({
    root,
    defaultValue: initial,
    locale,
    ariaLabel: "特性描述",
    tabIndent: false,
    preserveSource: true,
    exclude: ["Html", "Image", "Footnote"],
  });
  editor
    .addFeature(listItem)
    .addFeature(table, { selectCellOnClick: false })
    .addFeature(linkTooltip)
    .addFeature(placeholder)
    .addFeature(blockEdit)
    .addFeature(topBar);
  // A save or mode switch immediately after input must see the last keystroke.
  editor.editor.config((ctx) => ctx.set(listenerConfigCtx, { debounce: 0 }));
  editor.on((l) => l.markdownUpdated((_ctx, text) => update(text)));
  try {
    await editor.create();
    return () => editor.destroy();
  } catch (error) {
    await editor.destroy();
    throw error;
  }
}
