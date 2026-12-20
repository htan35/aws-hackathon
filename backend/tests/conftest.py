import sys
from pathlib import Path

# Ensure backend/ is on sys.path so `shared` is importable
BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
