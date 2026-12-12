# 科研 PPT · Research PPT

用一个 Skill 制作和修改可编辑的科研演示文稿。直接给出材料、听众和想讲清的问题即可。无需选择学科、场合、内容类别或页型。

[使用说明](SKILL.md) · [版式参数和可运行示例](GUIDE.md) · [只读检查器](inspect_pptx.py)

## 五页科研汇报模板

**[下载可编辑的 PowerPoint 模板](https://github.com/tg21k/research-ppt-skill/raw/refs/heads/main/research-template.pptx)**　·　[查看封面](cover.png)　·　[查看替换说明](GUIDE.md#替换模板内容)

这套示例用三种液冷板流道、五档流量，演示如何在同一份报告中呈现结构图、约束条件和定量比较。全部工况和数值均为虚构，两幅结构插图由 AI 生成。各页可以单独复制，使用技能时无需沿用示例主题或页序。

### 流道结构与筛选条件

![三种流道的俯视示意、五档流量、三项限值和液压功率换算公式](example.png)

### 三组曲线共用图例和流量刻度

![用三个独立纵轴比较冷板峰值温度、温差和压降，红色虚线标出各自上限](performance.png)

### 两块冷板的 96 个测点共用温度色标

![两组可编辑的六行八列温度矩阵，比较达到或超过 41 摄氏度的测点数](temperature.png)

### 从 15 个工况中筛出 3 个达标工况

![逐格标记超限原因，结合原生柱图与指标表比较液压功率和压降余量](selection.png)

<details>
<summary>展开查看封面与冷板分解图</summary>

![液冷板流道设计与温差控制，左侧为可编辑题名，右侧为冷板分解示意](cover.png)

</details>

## 安装

把下面这句话发给支持 Agent Skills 的助手。

> 请将 https://github.com/tg21k/research-ppt-skill 仓库根目录作为一个名为 research-ppt 的技能安装到我的用户技能目录。保留已有技能。

也可以下载仓库 ZIP，解压后将含有 `SKILL.md` 的目录命名为 `research-ppt`，放进 `~/.agents/skills/`。在 Codex 中可以用 `$research-ppt` 调用。使用自带安装器时传入 `--repo tg21k/research-ppt-skill --path . --name research-ppt`，用 `--dest` 指定技能父目录。

## 直接使用

> 用 $research-ppt 根据附件做一份 8 分钟的科研报告。优先放大原图，写明结论适用范围，在每页备注标明出处。

> 用 $research-ppt 只调整第 4–6 页。保留原文、母版、页序与所有数据，把三张图的绘图区对齐，保留比例尺和图例。

> 用 $research-ppt 将这些访谈节选与研究问题排成两页，保留匿名编号、分歧和原话，不推算出现频率。

## 可以怎样调整

- 指定模板时沿用模板。无模板时，默认使用深蓝标题带、白底和局部暗红强调。行列宽高按原图、公式和文字需要分配。
- 可以直接用助手现有的演示工具。附带的 [compose.cjs](compose.cjs) 可用 Node.js 与 PptxGenJS 从行列描述新建宽屏 PPTX，生成原生文本、表格、柱图、折线图、独立图片和演讲备注。复杂公式、特殊坐标轴和原稿增量编辑交给支持对应对象的工具。
- [inspect_pptx.py](inspect_pptx.py) 仅用 Python 标准库，只读清点页面、字体和对象，定位可能越界、整页图片和失效引用。结构检查后仍需看导出文件的实际渲染。依赖与命令见[工具说明](GUIDE.md)。

## 设计参考

借鉴 [bluewhite-ppt-skills](https://github.com/dminghao12-dotcom/bluewhite-ppt-skills) 的蓝白视觉层级、原图使用和逐页复核方法，以及 [ref-to-pptx-skill](https://github.com/forguse/ref-to-pptx-skill) 从参考稿量取比例、对照导出结果的思路。本仓库独立实现排版和检查工具，不依赖上述技能。仓库仅包含通用规则、工具与虚构示例。
