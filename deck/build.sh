#!/bin/zsh
# Builds the PickCheck 3 minute deck, adds transitions and fade-ins, and writes a PDF beside it.
# Uses the InfuSafe deck's node_modules unless this folder has its own (npm i).
set -e
D=${0:A:h}
[[ -d $D/node_modules ]] || export NODE_PATH=${NODE_PATH:-$D/../../../QNX-Global-Hackathon-2026-InfuSafe/code/deck/node_modules}
export PPTX_SKILL=${PPTX_SKILL:-$HOME/.claude/plugins/marketplaces/anthropic-agent-skills/skills/pptx}
P=$D/../../presentation
OUT=$P/PickCheck_3min_FINAL_with_notes.pptx
node $D/build_3min.js $OUT
python3 $D/add_transitions.py $OUT
python3 $D/add_animations.py $OUT
# Point LibreOffice at the system fonts so the PDF uses real Georgia and Arial, not look-alikes.
[[ -f /opt/homebrew/etc/fonts/fonts.conf ]] && export FONTCONFIG_FILE=/opt/homebrew/etc/fonts/fonts.conf
python3 $PPTX_SKILL/scripts/office/soffice.py --headless --convert-to pdf --outdir $P $OUT >/dev/null
echo "pdf: $P/PickCheck_3min_FINAL_with_notes.pdf"
