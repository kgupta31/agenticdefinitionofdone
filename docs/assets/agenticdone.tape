# Optional: a GIF of `agenticdone demo`, for places that cannot show the animated SVGs.
# Needs vhs (https://github.com/charmbracelet/vhs) and a built agenticdone on your PATH (`npm link`).
#   vhs docs/assets/agenticdone.tape
# Runs only on made-up data: `agenticdone demo` never reads your own logs.

Output docs/assets/agenticdone.gif
Set Shell "bash"
Set FontSize 15
Set Width 1180
Set Height 760
Set Padding 24
Set Theme "GitHub Dark"
Set TypingSpeed 60ms
Env AGENTICDONE_NOW "2026-12-20T12:00:00Z"
Env TZ "UTC"

Type "agenticdone demo"
Sleep 500ms
Enter
Sleep 8s
