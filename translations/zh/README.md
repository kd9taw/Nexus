# Nexus 简体中文（Chinese, Simplified）本地化套件

Nexus 是业余无线电的“一个窗口搞定全部”程序：CAT 控制电台，收发 FT8、CW、SSB、RTTY、PSK、SSTV 与 APRS，带硬件日志簿、通联地图、spot 列表和卫星跟踪。

程序目前支持英语、德语、西班牙语、法语、日语和俄语。加上简体中文，中文操作员就能用母语上机。

**状态：已完成。** `nexus-zh-translation.csv` 共 **11,159 行，全部填写（100%）**，对应 **10,457 条**界面文案 + 5 条启动页文字。其中 575 行是维护者为新增文案补的译文（`notes` 列写着 “Filled by the maintainer, pending translator review.”），等待译者复核。

---

## 需要做什么

用文本编辑器或表格软件打开 **`nexus-zh-translation.csv`**，填 **`chinese`** 列。

其余各列**不可修改**。程序按 `key` 列匹配行，改 key 或删行就等于丢了一条文案。保存时必须是 **UTF-8** 编码。

| 列 | 说明 |
|---|---|
| `priority` | 优先级，1（最核心界面）到 6。 |
| `key` | 文案的内部标识。**不要改。** |
| `english` | 英文原文。**不要改。** |
| `chinese` | **你的译文。** |
| `do_not_translate` | 必须原样保留在译文里的术语，用 `\|` 分隔。 |
| `notes` | 开发者的上下文提示。 |

空单元格在运行时自动回退成英文原文——不会崩、不会空，只是那一句显示英文。

---

## 译文的判断标准（不是字面直译）

这是给操作员在电台上看的界面，用词要跟空口上的说法、跟中文业余无线电社群的叫法一致，**不跟词典**。判断顺序是：先看这个控件实际在干什么 → 再查 [`GLOSSARY.md`](GLOSSARY.md) → 都没有，就按中文 ham 圈通行的说法，宁愿用行话，也不要字面直译。

几个已经定过的例子，可当标尺：

| 英文 | 字面直译（不要） | 这里用的 | 为什么 |
|---|---|---|---|
| `Over`（FT 时隙里的一次发射） | 结束 / 通联结束 | **本次发射** | over 是这一轮发射结束，不是整个 QSO 结束。 |
| `Hold Tx` | 保持发射 | **锁定发射频率** | “保持发射”读起来像持续发射，而它是把发射频率钉住。 |
| `Tune`（发载波） | 调谐 | **调谐发射** | 与转盘找信号的“调谐”区分开，同一个词在两处含义不同。 |
| `Licenses and credits` | 额度与致谢 | **许可证与致谢** | license 在这里是软件许可证，不是配额。 |
| `Orbital elements` | 星历 | **轨道根数** | 源文从头到尾没用过 ephemeris；两种译法都站得住，最后取行业叫法，取舍见下。 |

### 一处反复权衡的取舍：轨道根数

`Orbital elements` 在中文里有两个都能站住的译法，最后定在轨道根数：

| 方案 | 性质 | 取舍 |
|---|---|---|
| 轨道参数 | 科普叫法，通俗，不懂测轨的人也看得懂 | “参数”太泛：倾角、周期、频率、功率都能叫参数，指向不专一 |
| 轨道根数 | 航天测轨与业余卫星圈的行业通用叫法 | 与 CelesTrak、AMSAT（keps）资料的说法对得上，操作员手上拿的就是这些资料 |

界面是给操作员在电台上看的，术语得对上他手上的卫星资料，所以取行业叫法。

统一表述：

- `Orbital elements`、`element set`、`Keplerian elements`、`TLEs` 一律用轨道根数，菜单、图例、状态行、错误提示、日志列头都是。
- `element set` 可写轨道根数集；`AMSAT keps` 写 AMSAT 根数；开普勒根数（TLE）保持原样。
- 不再出现星历（英文源里没有 ephemeris），也不再出现轨道参数。术语表标了“不用”，防的是下一次回退。
- 繁体同词：軌道根數。

另外两条同样重要：

- **同一个东西，全库同一个名字。** 菜单项、提示语、日志列头指的是同一处界面，就必须用同一个词。设置里那栏叫“服务”，提示语里就不能写“集成与数据源”；叫“轨道根数”，正文里就不能冒出“星历”。
- **读起来要像一个中国 ham 在说话。** 一句话念出来别扭、或者像产品说明书，就重写，哪怕意思没错。

---

## 主要技术规则（会弄坏程序的那几条）

1. **占位符 `{{双花括号}}`**
   - 原文：`Imported {{count}} QSOs`
   - 译文：`已导入 {{count}} 个 QSO`
   - **禁止**：改括号里的名字（如 `{{数量}}`），或写成单括号 `{count}`。

2. **格式标记 `<b>…</b>`**
   - 原文：`<b>{{achievement}}</b> — turn on <b>{{feature}}</b>?`
   - 译文：`<b>{{achievement}}</b> —— 是否开启 <b>{{feature}}</b>？`
   - 标记必须成对闭合，并且**数量与英文一致**。多写一个不会变成粗体，会在屏幕上原样印出 `<b>`。英文用**全大写**表示强调的地方（如 `RECEIVER`），中文直接写正文即可，不要自己加 `<b>`。

3. **技术数字保留小数点（不是逗号）**
   - `14.074`、`2.4 kHz`、`45.45 baud`。
   - 中文行文里用逗号，但频率与技术参数**永远是点**。频率里出现逗号会让电台设到错误的频点。

4. **CW 宏：单花括号、全大写**
   - `{NAME}`、`{MYCALL}`、`{RST}`、`{MYSTATE}`。原样照抄。

5. **业余无线电术语**
   - `QSO`、`CW`、`RTTY`、`FT8`、`ADIF`、`Cabrillo`、`LoTW`、`QRZ`、`POTA`、`DX`、`QSY`、`CAT` 等保留英文，与空口上的说法一致。哪些词保留、哪些词译成中文，见 [`GLOSSARY.md`](GLOSSARY.md)。

---

## 复数（`::one` / `::few` / `::many` / `::other`）

英文带复数的每一条 key，在 CSV 里有四行：

```csv
logbook.import.imported::one,Imported {{count}} QSO        → 已导入 {{count}} 个 QSO
logbook.import.imported::few,Imported {{count}} QSOs       → 已导入 {{count}} 个 QSO
logbook.import.imported::many,Imported {{count}} QSOs      → 已导入 {{count}} 个 QSO
logbook.import.imported::other,Imported {{count}} QSOs     → 已导入 {{count}} 个 QSO
```

**中文四行写同一句**，一律带 `{{count}}`。`Intl.PluralRules('zh')` 对任何数字都只选 `other`，所以 `zh.ts` 里每条复数文案只是**一个字符串**（`ja.ts` 同一做法），转换器取 `other` 那一行。另外三行不是废行：后期维护者要改这条文案时，四行一起改才不会前后打架。

四行都必须填满。只填一半，`csv-to-catalog.py` 会拒绝生成目录并报错——空着的那一行意味着没人看过的句子。

---

## 优先级

| 级别 | 行数 | 内容 |
|---:|---:|---|
| **1** | **1,224** | 主框架：顶栏、连接状态、错误提示、频率/波段控制、QSO 表单、台站设置。 |
| 2 | 366 | 首次启动：向导、入门指引、启动页。 |
| 3 | 2,170 | 操作面：FT8/FT4 界面、日志簿、spot 列表、Needed 面板、瀑布图。 |
| 4 | 606 | 设置：音频、电台、连接、通知、备份。 |
| 5 | 4,224 | CW、话音、RTTY、PSK、SSTV、APRS、JS8、卫星、奖项、地图。 |
| 6 | 2,569 | 进阶：电台深度控制、旋转器、远程访问。 |
| | **11,159** | 另含 5 行启动页文字（`splashscreen.` 前缀）。 |

---

## 自动检查

改完译文，先重新生成目录（见下一节），再在 `ui/` 里跑目录测试：

```bash
python3 translations/zh/csv-to-catalog.py translations/zh/nexus-zh-translation.csv \
    -o ui/src/i18n/zh.ts --splash-out translations/zh/splash-zh.json
cd ui && npx vitest run src/i18n/placeholders.test.ts src/i18n/splash.test.ts src/i18n/locale-switch.test.ts src/features/macroSets.test.ts
```

转换器 `csv-to-catalog.py` 会拒绝生成并说明原因：列名不对、文件不是 UTF-8、同一个 key 出现两次、复数四行只填了一部分或缺 `other`、启动页文字只填了一部分。英文已改动或已删除的行会被跳过（那句显示当前英文），输出里会报出条数。2026 年 12 月 29 日之前发出的 CSV，请先运行 `python3 translations/respell-english.py 文件.csv`：英文原文已改为美式拼写，不先统一拼写，约 200 行好译文会被当作“英文已改动”而跳过。

`placeholders.test.ts` 逐条查：占位符 `{{...}}` 和格式标记与英文一致、技术数字没有冒出逗号、没有写成文字的 `\uXXXX`、复数没有被拼成两遍，以及英文的每个 key 在 `zh.ts` 里都有译文。`splash.test.ts` 查启动页文字齐全，`macroSets.test.ts` 查宏按钮的名字不会是“停止”这类词。

这些检查都**不评价**中文好不好——那是人的事，程序看不出来。也没有程序逐行核对 `do_not_translate` 列，那一列请人工对照。

---

## 生成 TypeScript 目录（`zh.ts`）

**这份 CSV 落后于程序已经自带的 `zh.ts`：在补齐更新之前，不要用它重新生成语言目录。**

译文定稿后，生成程序真正 import 的目录：

```bash
python3 csv-to-catalog.py nexus-zh-translation.csv -o ../../ui/src/i18n/zh.ts --splash-out splash-zh.json
```

`zh.ts` 是**生成物，不要手改**；要改就改 CSV 再跑一次。

启动页的 5 条文字不进 `zh.ts`：`--splash-out` 把它们写成 JSON，粘到 `ui/public/splashscreen.html` 的 `splash-strings` 块里 `"zh"` 之下。

---

## 已经上线的语言是什么样

`zh.ts` 以 `zh` 注册（**不是** `zh-CN`：上游两处守卫用 `/installCatalog\('([a-z-]+)'/` 抓这一行，大写的 `C` 会让整套译文从守卫里静默掉出去）。`initLocale()` 先匹配语言再匹配地区，所以 `zh` 这套同时服务 `zh-CN`、`zh-Hans`、`zh-SG`。

下面七处与本目录一起构成完整改动：

1. `ui/src/i18n/zh.ts` —— 本目录生成
2. `ui/src/main.tsx` —— `import { ZH }`，并在 `initLocale()` 之前 `installCatalog('zh', ZH)`
3. `ui/src/lan/main.tsx` —— “本网络上的台站”是**第二个 Vite 入口**，同样逐条 `installCatalog`。上游 `docs/i18n.md` 的加语言清单没有写它，照文档做的话这个窗口对中文用户仍是英文
4. `ui/src/i18n/useLocale.ts` —— `LOCALE_NATIVE_NAME` 加 `zh: '简体中文'`
5. `ui/src/i18n/placeholders.test.ts` —— `OTHER` 列表加 `['zh', ZH]`，否则三道路由检查看不到中文
6. `ui/public/splashscreen.html` —— `splash-strings` 加 `"zh"` 块
7. `docs/i18n.md` —— 语言清单，以及中文/日文为何不需要复数对象

`ui/src/tv/main.tsx`（电视大屏）对任何语言都不装目录，故未改动。

---

## 致谢与许可

英文原文、术语约定与校验脚本的形式来自上游 `translations/ru`（loloka）与 `translations/pt-BR` 两套；中文译文由 **BG5EQA**（业余无线电呼号，GitHub [@kmno4891](https://github.com/kmno4891)）整理，借助 AI 助手逐条校对。译文全部经人工复核，术语取舍见 [`GLOSSARY.md`](GLOSSARY.md)。

译文与套件脚本随 Nexus 一同按 **GPL-3.0-only** 发布。
