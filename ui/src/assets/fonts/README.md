# Bundled interface fonts

The interface draws its text in **Inter** and its readouts and feeds in **JetBrains Mono**, bundled
here so the app looks the same on Windows, macOS and Linux. Both fonts are under the **SIL Open
Font License 1.1**. Each font's licence, with its copyright line, is the `OFL.txt` beside it.
`src/fonts.css` declares them; the build copies a font into the app only when that stylesheet is
imported, and the build's licence step (`vite.config.ts`) then adds the font's `OFL.txt` to
`THIRD-PARTY.txt`, which Settings ▸ Licenses shows and every installer carries.

| | Inter | JetBrains Mono |
|---|---|---|
| Version | 4.1 (font version 4.001, `git-9221beed3`) | 2.304 |
| Release | <https://github.com/rsms/inter/releases/tag/v4.1> | <https://github.com/JetBrains/JetBrainsMono/releases/tag/v2.304> |
| Archive | `Inter-4.1.zip`, SHA-256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e` | `JetBrainsMono-2.304.zip`, SHA-256 `6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf` |
| Source file in the archive | `web/InterVariable.woff2` | `fonts/variable/JetBrainsMono[wght].ttf` |
| Copyright | Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter) | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) |
| Licence file | the archive's `LICENSE.txt`, kept as `inter/OFL.txt` unchanged | the archive's `OFL.txt`, kept as `jetbrains-mono/OFL.txt` unchanged |
| Reserved Font Name | none declared | none declared |
| Axes kept | weight 100–900, optical size 14–32 | weight 100–800 |
| Bundled file | `inter/InterVariable.woff2`, 314,576 bytes | `jetbrains-mono/JetBrainsMono.woff2`, 104,428 bytes |

Source-file SHA-256: Inter `693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3`,
JetBrains Mono `662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016`.

## Subsetting

Each bundled file is the upstream variable font cut down by `scripts/subset-fonts.py` (fontTools
4.60.1 with brotli 1.2.1, in a virtual environment) to the Latin, Cyrillic, Common and Inherited
Unicode scripts plus the basic Greek letters U+0391–U+03C9, which the interface uses as technical
symbols. That covers all nine interface languages' Latin and Cyrillic text; **Japanese and Chinese
are not in the bundled fonts and are drawn from the system's CJK fonts**, which the font stacks
name after the bundled family. All layout features, all variation axes and the whole name table
(copyright, licence, trademark records) are kept. Upright styles only: italic text is slanted by
the browser.

    scripts/subset-fonts.py Inter-4.1/web/InterVariable.woff2 ui/src/assets/fonts/inter/InterVariable.woff2
    scripts/subset-fonts.py 'JetBrainsMono-2.304/fonts/variable/JetBrainsMono[wght].ttf' ui/src/assets/fonts/jetbrains-mono/JetBrainsMono.woff2

The output is byte-for-byte reproducible with those versions.

## Why a modified font keeps its name

Subsetting makes a Modified Version under the OFL. Its condition 3 forbids a Modified Version to use
a **Reserved Font Name**, and a font reserves a name only by declaring it after its copyright
statement. Neither font declares one (their `OFL.txt` copyright lines and their name tables name
none), so the subsets keep the names Inter and JetBrains Mono. The fonts' name tables record "Inter
UI and Inter is a trademark of rsms." and "JetBrains Mono is a trademark of JetBrains s.r.o."; the
OFL grants no trademark rights, and Nexus uses the names only to say which fonts it bundles.
