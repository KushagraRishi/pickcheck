#!/bin/zsh
# Short looping GIFs for the "three ways it goes wrong" tiles: real Pexels footage
# (see animations/footage/CREDITS.md) with the overlays from make_assets.js burned in.
set -e
F=${FFMPEG:-/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg}
D=${0:A:h}
FOOT=$D/../../animations/footage
O=$D/assets/overlays
L=$D/assets/loops
PAL="split[a][b];[a]palettegen=max_colors=160:stats_mode=single[p];[b][p]paletteuse=new=1:dither=bayer:bayer_scale=4"

# 1. Two letters are enough: a gloved hand at a touch screen, the search fills with "ve" drugs.
$F -v error -y -ss 15.4 -t 3.6 -i $FOOT/02-typing-pexels-9574023.mp4 -loop 1 -t 3.6 -i $O/search_v.png -loop 1 -t 3.6 -i $O/search_ve.png -filter_complex \
 "[0]crop=1240:698:120:170,scale=640:360,fps=10[v];[v][1]overlay=0:0:shortest=1:enable='lt(t,1.1)'[v1];[v1][2]overlay=0:0:shortest=1:enable='gte(t,1.1)',scale=560:315:flags=lanczos,$PAL" \
 -t 3.6 $L/search.gif

# 2. Names look alike: two vials, two labels one letter group apart.
$F -v error -y -ss 0.5 -t 3.6 -i $FOOT/03-vials-pexels-8534418.mp4 -loop 1 -t 3.6 -i $O/lookalike_1.png -loop 1 -t 3.6 -i $O/lookalike_2.png -filter_complex \
 "[0]scale=640:360,fps=10[v];[v][1]overlay=0:0:shortest=1:enable='between(t,0.4,1.2)'[v1];[v1][2]overlay=0:0:shortest=1:enable='gte(t,1.2)',scale=560:315:flags=lanczos,$PAL" \
 -t 3.6 $L/lookalike.gif

# 3. Override skips the pharmacist: the drawer opens with no second check.
$F -v error -y -ss 0.4 -t 3.6 -i $FOOT/01-cabinet-pexels-6631289.mp4 -loop 1 -t 3.6 -i $O/override_1.png -loop 1 -t 3.6 -i $O/override_2.png -filter_complex \
 "[0]crop=1920:1080:64:0,scale=640:360,fps=10[v];[v][1]overlay=0:0:shortest=1:enable='lt(t,1.0)'[v1];[v1][2]overlay=0:0:shortest=1:enable='gte(t,1.0)',scale=560:315:flags=lanczos,$PAL" \
 -t 3.6 $L/override.gif

ls -la $L
