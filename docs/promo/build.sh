#!/usr/bin/env bash
# Builds the promo video from slides/NN.png and audio/NN.(mp3|wav), one clip per line of script-saudi.txt.
# Usage: bash docs/promo/build.sh  (run from the repo root; needs ffmpeg and python3). Output: docs/promo/out/qalbi-radar-promo.mp4
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p out; : > out/list.txt
for n in $(cut -d'|' -f1 script-saudi.txt); do
  a=$(ls audio/$n.* | head -1); d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$a")
  D=$(python3 -c "print(round($d+1.4,2))"); F=$(python3 -c "print(int(($d+1.4)*25))"); O=$(python3 -c "print($d+1.0)")
  ffmpeg -y -v error -loop 1 -i slides/$n.png -i "$a" -filter_complex "[0:v]scale=2304:1296,zoompan=z='1+0.06*on/$F':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=$F:s=1920x1080:fps=25,fade=t=in:st=0:d=0.4,fade=t=out:st=$O:d=0.4,format=yuv420p[v];[1:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=600|600,apad=whole_dur=$D[a]" -map "[v]" -map "[a]" -t $D -c:v libx264 -preset veryfast -crf 20 -c:a aac -b:a 160k out/seg$n.mp4
  echo "file 'seg$n.mp4'" >> out/list.txt
done
ffmpeg -y -v error -f concat -safe 0 -i out/list.txt -c copy out/voice.mp4
T=$(ffprobe -v error -show_entries format=duration -of csv=p=0 out/voice.mp4)
python3 pad.py "$T" out/pad.wav
ffmpeg -y -v error -i out/voice.mp4 -i out/pad.wav -filter_complex "[1:a]lowpass=f=1200,aecho=0.8:0.6:150:0.3,volume=0.35,aformat=channel_layouts=stereo[p];[p][0:a]sidechaincompress=threshold=0.03:ratio=4:attack=50:release=600[m];[0:a][m]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k out/qalbi-radar-promo.mp4
echo out/qalbi-radar-promo.mp4
