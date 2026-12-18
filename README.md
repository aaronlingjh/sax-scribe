# Sax Scribe
Audio / video / YouTube -> saxophone sheet music, auto key detection, random solo and BGM, key transposition.
Engines: Basic Pitch + Demucs (fast) or SheetSage2-Refined (accurate; weights CC BY-NC 4.0, non-commercial only).
Run: `pip install -r requirements.txt && uvicorn app:app` (Python 3.11). Note: YouTube often blocks server-side download; upload a file instead.
