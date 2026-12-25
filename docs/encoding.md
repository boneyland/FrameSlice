# How exports are encoded

Why exports made with the browser's own codecs use the settings they do, what else was tried, and how to measure it again. Measured in December 2026 with Chromium 159 and Firefox 163 on Linux. The settings are in `src/media/export/encoding.ts` and `src/media/export/limiter.ts`.

The aim is that a quality level gives similar quality and size as MP4 and as WebM, whatever the video.

## Settings

| | Chromium | Firefox |
|---|---|---|
| MP4 | H.264, variable bitrate | H.264, variable bitrate, told the frame rate |
| WebM | VP9, fixed quantizer with a limit | AV1 in realtime mode, variable bitrate. VP9 if there's no AV1 |
| Key frames | Every 5 seconds | Every 5 seconds |

A quantizer says how roughly a frame is compressed: higher is rougher and smaller. WebCodecs offers a constant bitrate, a variable bitrate or a fixed quantizer. It has no CRF.

Bitrates come from Mediabunny's formula, which goes by the codec and the number of pixels, but not the frame rate.

## Results

At Medium. Sizes are in Mbps, and quality is SSIM, where 1 is identical to the source.

| Clip | Chromium WebM | Chromium MP4 | Firefox WebM | Firefox MP4 |
|---|---|---|---|---|
| `simple` | 0.04 / 0.996 | 0.57 / 0.995 | 0.26 / 0.994 | 2.64 / 0.995 |
| `pan` | 0.58 / 0.891 | 3.16 / 0.900 | 1.93 / 0.893 | 2.88 / 0.902 |
| `moderate` | 2.72 / 0.886 | 3.22 / 0.893 | 2.53 / 0.932 | 3.20 / 0.933 |
| `60fps` | 4.23 / 0.884 | 6.46 / 0.895 | 3.80 / 0.932 | 3.93 / 0.931 |
| `complex` | 6.35 / 0.678 | 7.11 / 0.685 | **15.69** / 0.746 | 9.74 / 0.737 |

At Very high, `complex` is also larger as WebM in Chromium: 16.6 against 12.0.

### Very low

Meant for simple videos with a low bitrate to begin with. It's one more step down from Low, by as much as the other levels differ: Mediabunny's level 0, which is 0.9 Mbps for H.264 at 1080p.

| Clip | Level | Chromium WebM | Chromium MP4 | Firefox WebM | Firefox MP4 |
|---|---|---|---|---|---|
| `simple` | Very low | 0.03 / 0.995 | 0.58 / 0.995 | 0.26 / 0.994 | 0.88 / 0.995 |
| | Low | 0.04 / 0.995 | 0.57 / 0.995 | 0.27 / 0.994 | 1.69 / 0.995 |
| `moderate` | Very low | 1.35 / 0.860 | 2.74 / 0.877 | 2.53 / 0.932 | 2.12 / 0.930 |
| | Low | 1.88 / 0.876 | 2.72 / 0.878 | 2.53 / 0.932 | 2.11 / 0.930 |
| `complex` | Very low | 3.34 / 0.667 | 6.87 / 0.684 | 15.69 / 0.746 | 9.74 / 0.737 |
| | Low | 5.54 / 0.678 | 6.87 / 0.684 | 15.69 / 0.746 | 9.75 / 0.737 |

- It helps most where the bitrate is what limits a video: simple MP4s in Firefox, and WebM in Chromium.
- **Firefox's cap** on the quantizer leaves the rest as large as at Low.
- **Chromium's H.264 encoder has a cap too**, at 42 of 51 on this computer, where it encodes in software. Asking for a constant bitrate, realtime mode or half the bitrate again didn't get past it. On `pan`, Very low even took as much as Low (1.68 Mbps) for a rougher picture (0.857 against 0.890).
- For WebM in Chromium, the quantizer may rise to 230 rather than 215, or complex videos would hardly shrink. At 245, `moderate` dipped to 0.790.

To repeat this, with FFmpeg installed:

```sh
scripts/encoding/clips.sh /tmp/clips
BROWSER=/path/to/browser node scripts/encoding/bench.mjs /tmp/clips/*.mp4
```

The clips are generated, so they only stand in for real videos. Sizes in the sections below come from earlier versions of them, so compare those numbers only with each other.

## Chromium: a fixed quantizer with a limit

Chromium had no fixed quantizer for H.264 on the computer this was tested on, so Mediabunny fell back to a bitrate there, while VP9 got a quantizer. That is how the two formats drifted apart. None of the encoder's own modes suited every video. For WebM at Medium, with a target of 1.9 Mbps:

| Mode | Very simple | Slow pan | Moderate | Very complex |
|---|---|---|---|---|
| Fixed quantizer | 0.03 | 0.8 | 4.7 | **27.3** |
| Variable bitrate | 1.0 | **5.9** | 1.9 | 3.8 |
| Constant bitrate | **1.9** | 2.1 | 2.0 | 3.5 |
| Quantizer with a limit | 0.03 | 0.8 | 2.7 | 6.6 |

- A **fixed quantizer** gives the best quality for its size, but has no limit.
- A **variable bitrate** went to three times its target on the slow pan.
- A **constant bitrate** is used up even by still pictures.

So `QuantizerLimiter` starts at the fixed quantizer and raises it only while a video runs over the bitrate. Easy videos never notice it.

- **Allowance: 1 second's worth of bitrate.** Enough for a key frame or a short burst. Short, complex videos end up over the bitrate because of it. It was the first value tried, and wasn't tuned.
- **Highest quantizer: 215 of 255**, or 230 at Very low. Without one, `complex` came out at 3.2 Mbps but looked rough (0.646). At 205, 215, 225 and 235 it took 7.9, 6.6, 5.0 and 4.2 Mbps. 215 matched the MP4 in both size and quality (6.7 Mbps and 0.686). It makes no difference to simpler videos.
- **Bitrate: Mediabunny's for VP9.** With H.264's, which is higher, `moderate` came out larger than the MP4 (4.0 against 3.2).

Conversion can't change the quantizer from frame to frame, so these exports go frame by frame (`exportFrames`), as Firefox's do.

The quantizer is read for each frame as it's encoded, not as it's added. A higher frame rate repeats frames, and the repeats after the last one would otherwise get the lowest quantizer, whatever the limiter says.

**Frames are only redrawn when an edit needs it.** Redrawing goes through a canvas, and the result is full-range sRGB rather than ordinary video range, which some players show with the wrong contrast. Edited videos still come out that way, and so do several files joined together. Parts of a single file don't.

## See-through videos

The results can't be see-through, so frames are painted on black. That takes redrawing even without edits, for MP4 as well. Otherwise the encoder drops the transparency and shows whatever colour is stored under it: a test clip with a soft round shape came out as solid red. Chromium's encoder got frames that had been redrawn right even without being told, but that may not go for others. Not tried in Firefox.

## HDR videos

Tried with a 10-bit PQ video, and AV1 and VP9 copies of it, as Firefox can't decode 10-bit H.264.

| | Without edits | Redrawn |
|---|---|---|
| Chromium | 8-bit, still labelled as HDR | Converted to SDR |
| Firefox | Washed out | Washed out |

Firefox hands out HDR frames as ordinary RGB without converting the colours, and the result is labelled as SDR. Neither redrawing nor MP4 helps, so HDR videos go to the built-in FFmpeg there (`keepsHdr`). It's slower, but keeps the HDR label. Its results are 8-bit too, so smooth skies may show bands.

## Firefox: AV1

Firefox caps the quantizer at 35 for every codec ([bug 2096912](https://bugzilla.mozilla.org/show_bug.cgi?id=2096912)). H.264's scale ends at 51, but that of VP8, VP9 and AV1 ends at 63, so for them the cap is quite a fine quality. Complex videos can't go below a certain size, whatever the bitrate: asked for 0.7 or 4 Mbps, VP9 gave 5.2 and 5.7. Pages can't change the cap.

Firefox also ignores a fixed quantizer ([bug 1871457](https://bugzilla.mozilla.org/show_bug.cgi?id=1871457)), so Chromium's way doesn't work there.

At Medium, for `moderate`:

| Encoder | Mbps | Seconds | SSIM |
|---|---|---|---|
| VP9, realtime | 5.3 | 7.6 | 0.913 |
| VP9, quality mode | 2.9 | 19.9 | 0.915 |
| VP8, realtime | 4.8 | 5.2 | 0.907 |
| AV1, realtime | 3.0 | 8.1 | 0.929 |
| H.264 (MP4) | 3.2 | 4.7 | 0.929 |

AV1 in quality mode didn't finish within the time allowed. Mediabunny encodes a frame in Firefox to see whether a codec works, so `pickCodec` asks for realtime mode there too. Otherwise it would try the slow mode for every new size. AV1's drawback is that some older players can't open it, which the export panel says.

AV1 gets 1.5 times Mediabunny's bitrate for it, which is what VP9 would get. Mediabunny's own number was too little for realtime mode. With the default cap it changes little, as complex videos are over it anyway. It matters more once the cap is raised.

### MP4: telling the encoder the frame rate

Without it, MP4s start out blurry, for up to about half a second. The cap mostly hides this, as it doesn't let the encoder go that rough. With the cap at 63 (see below) it's plain to see. SSIM of the first frame, and Mbps of the first 3 seconds, at Medium:

| Clip | Cap 63, not told | Cap 63, told | Cap 35, not told | Cap 35, told |
|---|---|---|---|---|
| `pan` | 0.771 / 1.1 | 0.893 / 2.4 | 0.870 / 2.1 | 0.893 / 2.4 |
| `moderate` | 0.918 / 2.0 | 0.955 / 3.3 | 0.953 / 3.2 | 0.955 / 3.3 |
| `60fps` | 0.918 / 2.2 | 0.951 / 3.2 | 0.953 / 3.9 | 0.953 / 3.9 |

- **The bitrate doesn't have to follow the frame rate for this.** A pan at 15, 30 and 60 fps started at 0.918, 0.893 and 0.889, and came to 0.905, 0.893 and 0.897 overall. At 60 fps, twice the bitrate gave 0.911 for twice the size.
- **WebM isn't affected.** AV1 gave the same file either way.
- **Frame times stay as they are.** `frameRateHint` goes straight into the encoder's settings, as Mediabunny's own option also rounds frame times to the rate. Conversion can't do that, so these exports go frame by frame too.

### If Mozilla raises the cap

People can already raise it with `media.ffmpeg.encoder.quantizer-max` in `about:config`, and `--qmax` does so in the benchmark. At Medium:

| Clip and format | Cap 35 | Cap 45 | Cap 63 |
|---|---|---|---|
| `moderate`, AV1 at Mediabunny's bitrate | 3.0 | 1.3 | 1.2 |
| `moderate`, MP4 | 3.2 | 3.1 | 2.4 |
| `complex`, AV1 now | 15.7 | not measured | 1.9 |

- WebM then follows its bitrate, so complex videos get much smaller and rougher.
- Dips at key frames get deeper.

The MP4 numbers are from before the encoder was told the frame rate. Then check whether the quality levels still suit, and whether AV1 is still better than VP9.

## Both: key frames 5 seconds apart

A key frame stores the whole picture afresh. On a tight bitrate it comes out rougher, and the next frames take a second or so to bring the detail back. With Mediabunny's 2 seconds, this showed as pulsing. In Firefox, on the slow pan:

| | Every 2 seconds | Every 5 seconds |
|---|---|---|
| WebM | 2.8 Mbps, 0.868 | 1.7 Mbps, 0.877 |
| MP4 | 3.4 Mbps, 0.895 | 3.0 Mbps, 0.900 |

Each dip is as deep as before, but there are fewer. Players may be a little slower to seek.

## Decided against

- **Telling Chromium the frame rate.** At 30 fps it changes next to nothing. At 60 fps, Chromium seems to assume 30 without it, so videos get up to twice the bitrate, which they need, as Mediabunny's formula ignores the frame rate. With it, a 60 fps MP4 went from 6.7 to 5.5 Mbps, and from 0.896 to 0.882. Chromium's MP4s don't start out blurry. It's only told when somebody chooses a frame rate.
- **CRF through the built-in FFmpeg, as a choice.** It would give steady quality, but needs a download of about 35 MB and should be much slower. The FFmpeg command in the app uses CRF already.
- **Making the FFmpeg command match the browser.** The encoders differ, so the files would too, and the command is there for its higher quality.

## Not checked

Safari, HLG videos, HDR in Firefox on Windows and macOS, Chromium before version 145 (its VP9 quantizers end at 63 rather than 255, which is allowed for but not tried), and computers where Chromium encodes with the graphics card.
