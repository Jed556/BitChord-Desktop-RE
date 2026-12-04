# Settings icons

Settings follow [BitChord Android v1.9 SettingsSheet.kt](https://github.com/kushagrasinghx/BitChord/blob/v1.9/app/src/main/java/com/music/bitchord/ui/screens/SettingsSheet.kt) and [SfIcons.kt](https://github.com/kushagrasinghx/BitChord/blob/v1.9/app/src/main/java/com/music/bitchord/ui/icons/SfIcons.kt). Glyphs render at 22 px with a 14 px label gap.

The SF paths are copied from the monochrome Kotlin vectors in [Jetpack_SF_Symbols 1.1.1](https://github.com/cosmictaserdev-creator/Jetpack_SF_Symbols/tree/1.1.1/sfsymbols/src/commonMain/kotlin/composables/sfsymbols/monochrome). Each JSON entry retains its original symbol name. The SVG transform reproduces SfIcons' centered 31-unit canvas, 0.45-unit padding, fit scaling, and opaque 0.9-unit outline. The port's license and Apple symbol notice are retained in sf-symbols-LICENSE.txt.

Google Material Icons paths: https://github.com/google/material-design-icons/tree/master/src
License: Apache 2.0, retained in material-icons-LICENSE.txt. Only the settings glyphs are bundled, with no runtime font or network request.

The Dolby double-D asset comes from the original BitChord app/src/main/res/drawable/ic_dolby_atmos.xml and retains the project GPL-3.0-only license. Dolby is a trademark of Dolby Laboratories. Theme keeps its Material Brightness4 glyph, as in v1.9.

Desktop-only rows use matching symbols. Glyphs inherit the active text color and are decorative so row labels remain the accessible names. All paths are bundled without runtime fonts or network requests.

Accounts and audio quality stay on the overview. Downloads, playback, appearance, local music, storage, your data, miscellaneous, and language open category pages. Miscellaneous includes the advanced controls. Streaming quality, download quality, and AutoMix performance open checked choice lists; theme uses a segmented selector. Desktop keeps its existing toggle styling and supported settings; Android-only performance, DAC modes, Wear OS, and launcher-icon controls are not exposed.
