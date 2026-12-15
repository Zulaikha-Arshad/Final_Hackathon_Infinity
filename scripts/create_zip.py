import os
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT_ZIP = ROOT / "ShifaCare_AI_Clinic_Booking_Assistant.zip"

EXCLUDE_DIRS = {
    "node_modules",
    "dist",
    "data",
    ".git",
    ".next",
    "__pycache__",
}

EXCLUDE_FILES = {
    ".env",
    ".env.local",
    "ShifaCare_AI_Clinic_Booking_Assistant.zip",
}

EXCLUDE_EXTENSIONS = {".db", ".db-wal", ".db-journal", ".log"}


def build_zip() -> None:
    if OUTPUT_ZIP.exists():
        OUTPUT_ZIP.unlink()

    added_files = []
    with zipfile.ZipFile(OUTPUT_ZIP, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for dirpath, dirnames, filenames in os.walk(ROOT):
            dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE_DIRS)
            for filename in sorted(filenames):
                if filename in EXCLUDE_FILES or filename.startswith(".env.local"):
                    continue
                if Path(filename).suffix.lower() in EXCLUDE_EXTENSIONS:
                    continue
                full_path = Path(dirpath) / filename
                rel_path = full_path.relative_to(ROOT)
                zf.write(full_path, arcname=str(rel_path))
                added_files.append(str(rel_path))

    print(f"Created {OUTPUT_ZIP.name} ({OUTPUT_ZIP.stat().st_size} bytes, {len(added_files)} files)")


if __name__ == "__main__":
    build_zip()
