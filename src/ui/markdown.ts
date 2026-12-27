import { tasklist } from "@mdit/plugin-tasklist";
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, breaks: true }).use(tasklist,{disabled:true,label:false});
md.renderer.rules.image = (tokens, i) =>
  md.utils.escapeHtml("〔图片 · " + (tokens[i].content || "未加载") + "〕");
md.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i].attrSet("target", "_blank");
  tokens[i].attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, i, options);
};
export const renderDescription = (value: string) => md.render(value);
