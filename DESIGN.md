# Lyra: design rules

**Job to be done:** When a song is playing, I want its lyrics in front of me, in time
and beautifully staged, without having to babysit the sync.

**Direction:** A dark concert stage. The song's own artwork becomes the light show, and the
words are the performer. Nothing on screen competes with the line being sung.

**One memorable thing:** Lines cascade into place one after another, and each word lights up
and lifts as it's sung. Held notes glow. Instrumental breaks breathe with the music.

## Typography
- Display / lyrics: **Bricolage Grotesque** (variable, self-hosted), weight 760–800, tight tracking (-0.02em).
- UI: Bricolage Grotesque 450–600 at small sizes.
- Numbers / timecodes: **JetBrains Mono** 500, tabular.
- Scale: lyric `clamp(30px, 8.4vw, 46px)` vs UI 13–15px (about 3x contrast).

## Color
Tokens live in `css/app.css` `:root`. There are three layers: primitives (`--ds-*`), semantic aliases
(`--c-*`), and the components, which use only the aliases.
- Ink `#0b0a0d` base, paper `#f6f1e7` text (warm, not pure white).
- Signal coral `#ff6b3d`: the one brand accent, used only for **live states** (mic listening, recording).
- Album palette (`--art-1..3`), extracted at runtime, drives only the background and the sung-word glow.
- Dim text is paper at 34% alpha. Never put grey text on a colored background.

## Motion
- Springs, not easing curves, for lyric scroll (stiffness 150, damping 22). The cascade adds 38ms per line of distance.
- Word fill is continuous (driven per frame). The word lift is 0.05em.
- UI chrome: 180ms fade/slide. With `prefers-reduced-motion` there is no cascade, blur or breathing.

## Shape & space
- Spacing scale: 4, 8, 12, 16, 24, 32, 48.
- Radius scale: 6 (chips), 14 (sheets, rows), 999 only for the round play button.
- No cards-in-cards, no glass panels everywhere. The single sheet uses a solid dark surface.

## Avoid
Purple-blue gradients, emoji icons, pulsing badges that aren't live, centered hero + 3 cards,
one radius on everything, grey text on color.
