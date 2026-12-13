import sys
from pathlib import Path

GERADOR_DIR = str(Path(__file__).resolve().parent)
if GERADOR_DIR not in sys.path:
    sys.path.insert(0, GERADOR_DIR)
