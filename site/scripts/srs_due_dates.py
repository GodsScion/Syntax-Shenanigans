"""Due dates by srs.py's own due_date(), for the parity test in src/lib/parity.test.ts.

  python3 scripts/srs_due_dates.py <path to interview-prep/srs.py> <log csv>

Imports srs.py by path and only reads it; bytecode is not written next to it.
Prints {problem id: due date, or null once retired}.
"""
import csv
import importlib.util
import json
import sys
from datetime import date

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("srs", sys.argv[1])
srs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srs)

with open(sys.argv[2], newline="") as f:
    rows = [(date.fromisoformat(d), pid, g) for d, pid, g in csv.reader(f)]
due = {pid: srs.due_date(e) for pid, e in srs.by_problem(rows).items()}
print(json.dumps({pid: d.isoformat() if d else None for pid, d in sorted(due.items())}, indent=1))
