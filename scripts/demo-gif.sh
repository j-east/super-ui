#!/usr/bin/env bash
# Turn one or more screen recordings into a README GIF and an X-ready MP4. Several files are joined in order,
# and a file may carry a time range: demo.mov@24-36 takes seconds 24 to 36 of it.
# Usage: scripts/demo-gif.sh before.mov@4-9 after.mkv@109-115 after.mkv@289-295
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: demo-gif.sh <recording> [more recordings...]" >&2; exit 2; }
out_dir="$(cd "$(dirname "$0")/.." && pwd)/docs"
fps=12
gif_size=960x600
mp4_size=1280x800

# One filter graph that fits every input into the same frame (letterboxed if needed) and joins them, so clips from different tools line up.
fit="scale=SIZE:force_original_aspect_ratio=decrease:flags=lanczos,pad=SIZE:(ow-iw)/2:(oh-ih)/2:color=#262624,setsar=1,fps=$fps"
inputs=(); chain=""; n=0
for arg in "$@"; do
  f="${arg%@*}"; range=""; [ "$f" != "$arg" ] && range="${arg##*@}"
  if [ -n "$range" ]; then inputs+=(-ss "${range%-*}" -to "${range#*-}" -i "$f"); else inputs+=(-i "$f"); fi
  chain+="[$n:v]$fit[v$n];"; n=$((n+1))
done
labels=""; for ((i=0;i<n;i++)); do labels+="[v$i]"; done
join="$chain${labels}concat=n=$n:v=1:a=0[v]"

# MP4 for X / Reddit: h264, no audio.
ffmpeg -y "${inputs[@]}" -filter_complex "${join//SIZE/${mp4_size/x/:}}" -map "[v]" -an -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart "$out_dir/demo.mp4"

# GIF for the README: two-pass palette for clean colors and small size.
ffmpeg -y "${inputs[@]}" -filter_complex "${join//SIZE/${gif_size/x/:}};[v]palettegen=stats_mode=diff[p]" -map "[p]" "$out_dir/palette.png"
ffmpeg -y "${inputs[@]}" -i "$out_dir/palette.png" -filter_complex "${join//SIZE/${gif_size/x/:}};[v][$n:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[g]" -map "[g]" "$out_dir/demo.gif"
rm -f "$out_dir/palette.png"

ls -lh "$out_dir/demo.mp4" "$out_dir/demo.gif"
echo "If demo.gif is over 10 MB, trim the clips or lower fps/gif_size at the top of this script."
