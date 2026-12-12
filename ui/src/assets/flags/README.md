# Country flags

The `flag-*.svg` pictures are from **Twemoji**, © 2014–2021 Twitter, © 2022–present Jason Sofonia &
Justine De Caires and the other Twemoji contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The licence text is
`licenses/ui/TWEMOJI-GRAPHICS-LICENSE.txt`, and the credit is in `NOTICE`, `README.md` and, in the app,
Settings ▸ Licenses.

- Source: <https://github.com/jdecked/twemoji>, tag `v17.0.3`, commit
  `b6b55fef1e8636b540a6d016a4729ca8cdf2e60b`, folder `assets/svg/`.
- Changes: renamed only. Each file holds upstream's bytes; its name is the flag's code in
  `ui/src/features/entityFlag.ts` instead of its Unicode code points (`flag-ES.svg` is
  `1f1ea-1f1f8.svg`; `SH-AC` and `SH-TA` are upstream's `AC` and `TA`; `GB-ENG`, `GB-SCT` and `GB-WLS`
  are the `gbeng`, `gbsct` and `gbwls` tag sequences).
- Only the flags `entityFlag.ts` names are here. `ui/src/features/flagArt.test.ts` fails on one missing or
  left over, and on a file that holds anything but plain shapes.
