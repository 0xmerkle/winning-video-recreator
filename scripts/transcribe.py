"""Word-level transcript of one clip with faster-whisper, for the QA speech checks.

  python transcribe.py <clip>  ->  {"words": [{"word": "Shared", "start": 2.9, "end": 3.2}, ...], "duration": 5.04}

Run with any Python that has faster-whisper (on the Mac Mini: Hermes's venv). Set WVR_WHISPER_PYTHON to it.
The model is "base" (small, CPU, int8): good enough for short UGC lines.
"""
import json
import sys

from faster_whisper import WhisperModel

model = WhisperModel("base", device="cpu", compute_type="int8")
segments, info = model.transcribe(sys.argv[1], language="en", word_timestamps=True, vad_filter=False)
words = [{"word": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2)} for s in segments for w in (s.words or [])]
print(json.dumps({"words": words, "duration": round(info.duration, 2)}))
