import assert from "node:assert/strict";

export const NOTO_FAMILY = {
  "zh-Hans": "Noto Sans CJK SC", "zh-Hant": "Noto Sans CJK TC",
  ja: "Noto Sans CJK JP", ko: "Noto Sans CJK KR",
};
export const GUARD = String.raw`\IfPackageLoadedTF{xeCJK}{}{\usepackage{xeCJK}}`;

export function assembleXetexDocument(c) {
  const family = NOTO_FAMILY[c.main];
  assert.ok(family, `unknown main language: ${c.main}`);
  const lines = [String.raw`\documentclass{standalone}`, String.raw`\usepackage{tikz}`];
  for (const part of [c.preamble, c.blockPreamble]) if (part) lines.push(part);
  lines.push(GUARD);
  if (c.hangulBlocks) {
    lines.push(String.raw`\xeCJKDeclareSubCJKBlock{TexkitHangul}{"3130->"318F,"AC00->"D7A3,"FFA0->"FFDC}`,
      String.raw`\xeCJKDeclareSubCJKBlock{TexkitHangulJamo}{"1100->"11FF,"A960->"A97F,"D7B0->"D7FF}`,
      String.raw`\XeTeXinterchartoks\XeTeXcharclass"1100 \XeTeXcharclass"1100 = {}`);
  }
  const options = c.hangulBlocks
    ? "[TexkitHangul=Noto Sans CJK KR,TexkitHangulJamo=Noto Sans CJK KR]" : "";
  for (const [role, command] of [["rm", "main"], ["sf", "sans"], ["tt", "mono"]]) {
    lines.push(String.raw`\csname xeCJK_family_if_exist:eF\endcsname{\CJK${role}default}{\setCJK${command}font{${family}}${options}}`);
  }
  lines.push(String.raw`\tracinglostchars=3`, String.raw`\begin{document}`, c.body, String.raw`\end{document}`);
  return lines.join("\n") + "\n";
}
