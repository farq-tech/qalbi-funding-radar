# Builds the final video from a recording: frames (with timestamps) + narration placed at each step's start
# + a quiet music bed + chapter marks + an Arabic subtitle track.
# python3 assemble.py <recordDir> <out.mp4>
import json, os, subprocess, sys, wave, array, math

rec, out = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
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
