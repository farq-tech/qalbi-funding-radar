# Builds the final video from a recording: frames (with timestamps) + narration placed at each step's start
# + chapter marks (music only with WALK_MUSIC=1) + an Arabic subtitle track.
# python3 assemble.py <recordDir> <out.mp4>
import json, os, subprocess, sys, wave, array, math

rec, out = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
walk = os.environ.get('WALK_DIR') or here  # folder with narration.tsv
audio_dir = os.environ.get('AUDIO_DIR') or os.path.join(walk, 'audio')
data = json.load(open(os.path.join(rec, 'timeline.json')))
frames, timeline = data['frames'], data['timeline']
t0 = frames[0]['t']
end = data['end'] - t0

# Video: each frame shown until the next one.
with open(os.path.join(rec, 'frames.txt'), 'w') as f:
    for i, fr in enumerate(frames):
        nxt = frames[i + 1]['t'] if i + 1 < len(frames) else data['end']
        f.write(f"file 'frames/{fr['name']}'\nduration {max(0.001, nxt - fr['t']):.4f}\n")
    f.write(f"file 'frames/{frames[-1]['name']}'\n")
video = os.path.join(rec, 'video.mp4')
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', os.path.join(rec, 'frames.txt'),
                '-vf', 'scale=1920:1080:flags=lanczos,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
                '-movflags', '+faststart', video], check=True)

# Narration: every step's audio at its start (plus a short lead-in).
SR = 22050
total = int((end + 1) * SR)
buf = array.array('h', bytes(2 * total))
lines = dict(l.rstrip('\n').split('\t', 1) for l in open(os.path.join(walk, 'narration.tsv' if os.path.exists(os.path.join(walk, 'narration.tsv')) else 'lines.tsv'), encoding='utf-8'))
subs = []
for st in timeline:
    w = wave.open(os.path.join(audio_dir, f"{st['id']}.wav"))
    assert w.getframerate() == SR and w.getnchannels() == 1
    a = array.array('h', w.readframes(w.getnframes()))
    start = int((st['t'] - t0 + 0.25) * SR)
    for i, v in enumerate(a):
        j = start + i
        if j < total: buf[j] = v
    subs.append((st['t'] - t0 + 0.25, st['t'] - t0 + 0.25 + len(a) / SR, lines[st['id']]))
voice = os.path.join(rec, 'voice.wav')
w = wave.open(voice, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(buf.tobytes()); w.close()

# No music by default; WALK_MUSIC=1 adds the quiet bed generated here (no third-party rights).
MUSIC = os.environ.get('WALK_MUSIC') == '1'
if MUSIC:
    subprocess.run(['python3', os.path.join(here, 'pad.py'), str(end + 1), os.path.join(rec, 'pad.wav')], check=True)

# Subtitles: one cue per sentence-ish chunk, timed proportionally inside each narration.
def ts(x):
    h, x = divmod(x, 3600); m, s = divmod(x, 60)
    return f"{int(h):02d}:{int(m):02d}:{int(s):02d},{int((s - int(s)) * 1000):03d}"
cues = []
for a, b, text in subs:
    parts = [p.strip() for p in text.replace('؟', '؟|').replace('. ', '.|').replace('، و', '،|و').split('|') if p.strip()]
    n = sum(len(p) for p in parts); t = a
    for p in parts:
        d = (b - a) * len(p) / n
        cues.append((t, t + d, p)); t += d
with open(os.path.join(rec, 'subs.srt'), 'w', encoding='utf-8') as f:
    for i, (a, b, p) in enumerate(cues, 1):
        f.write(f"{i}\n{ts(a)} --> {ts(b)}\n{p}\n\n")

# Chapters.
marks = [(st['t'] - t0, st['chapter']) for st in timeline if st.get('chapter')]
with open(os.path.join(rec, 'meta.txt'), 'w', encoding='utf-8') as f:
    f.write(';FFMETADATA1\ntitle=دليل استخدام مرصد قلبي\n')
    for i, (a, name) in enumerate(marks):
        b = marks[i + 1][0] if i + 1 < len(marks) else end
        f.write(f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={int(a*1000)}\nEND={int(b*1000)}\ntitle={name}\n")
json.dump([{'start': round(a, 1), 'title': n} for a, n in marks], open(os.path.join(rec, 'chapters.json'), 'w'), ensure_ascii=False)

voice_chain = '[1:a]aformat=sample_rates=44100:channel_layouts=stereo,highpass=f=70,acompressor=threshold=0.2:ratio=2.5:attack=10:release=200,volume=1.6'
if MUSIC:
    inputs = ['-i', video, '-i', voice, '-i', os.path.join(rec, 'pad.wav'), '-i', os.path.join(rec, 'subs.srt'), '-i', os.path.join(rec, 'meta.txt')]
    graph = (voice_chain + ',asplit=2[v][vk];'
             '[2:a]aformat=sample_rates=44100:channel_layouts=stereo,lowpass=f=1100,volume=0.18[m];'
             '[m][vk]sidechaincompress=threshold=0.02:ratio=6:attack=40:release=700[md];'
             '[v][md]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]')
    s_in, m_in = '3', '4'
else:
    inputs = ['-i', video, '-i', voice, '-i', os.path.join(rec, 'subs.srt'), '-i', os.path.join(rec, 'meta.txt')]
    graph = voice_chain + ',alimiter=limit=0.95[a]'
    s_in, m_in = '2', '3'
subprocess.run(['ffmpeg', '-y', '-v', 'error', *inputs, '-filter_complex', graph,
                '-map', '0:v', '-map', '[a]', '-map', s_in + ':s', '-map_metadata', m_in, '-map_chapters', m_in,
                '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=ara',
                '-metadata:s:a:0', 'language=ara', '-movflags', '+faststart', out], check=True)
print(out, round(end / 60, 1), 'min', len(marks), 'chapters')
