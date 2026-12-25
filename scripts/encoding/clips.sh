#!/bin/sh
# Makes the clips that docs/encoding.md measures. Needs FFmpeg.
# Usage: scripts/encoding/clips.sh FOLDER
set -eu
folder=${1:?Name a folder for the clips}
mkdir -p "$folder"
cd "$folder"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
# Some shells skip EXIT when a signal stops them.
trap 'exit 1' HUP INT TERM

encode() { # name, then FFmpeg's inputs and filters
  name=$1; shift
  ffmpeg -v error -y "$@" -c:v libx264 -crf 17 -preset veryfast -threads 4 -pix_fmt yuv420p "$name.mp4"
}
zoom='mandelbrot=s=1920x1080:r=30:end_scale=0.01:maxiter=300'

encode simple -f lavfi -i "gradients=s=1920x1080:r=30:d=12:speed=0.002:nb_colors=3:c0=0x204080:c1=0xc06040:c2=0x40a070:x0=0:y0=0:x1=1919:y1=1079:seed=1" \
  -vf "drawtext=text='%{eif\:t\:d}':fontsize=200:x=800:y=400:fontcolor=white"
encode moderate -f lavfi -i "$zoom" -t 4 -vf "hue=s=2,hqdn3d=12:12:12:12,gblur=1.2,noise=alls=2:allf=t"
encode complex -f lavfi -i "$zoom" -t 4 -vf "hue=s=2,noise=alls=12:allf=t"
encode 60fps -i moderate.mp4 -vf "setpts=N/60/TB" -r 60

# A slow pan over a detailed picture, which shows best how quality dips at key frames.
ffmpeg -v error -y -f lavfi -i "$zoom" -ss 3 -frames:v 1 -vf "hue=s=2,noise=alls=12:allf=t,hqdn3d=8,scale=2304:1296" "$scratch/still.png"
encode pan -loop 1 -framerate 30 -t 9 -i "$scratch/still.png" -vf "crop=1920:1080:x=n:y=n/2,noise=alls=3:allf=t"
