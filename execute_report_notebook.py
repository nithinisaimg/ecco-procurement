"""
Execute the generated notebook using nbconvert's ExecutePreprocessor so all
plots and tables are embedded directly into the .ipynb JSON format.
"""

import os
import nbformat
from nbconvert.preprocessors import ExecutePreprocessor

NOTEBOOK_PATH = os.path.abspath("ECCO_Procurement_Intelligence_Project_Report.ipynb")

print(f"Reading notebook from: {NOTEBOOK_PATH}")
with open(NOTEBOOK_PATH, "r", encoding="utf-8") as f:
    nb = nbformat.read(f, as_version=4)

print("Executing all notebook cells...")
ep = ExecutePreprocessor(timeout=600, kernel_name="python3")

try:
    ep.preprocess(nb, {"metadata": {"path": os.getcwd()}})
    print("✓ All notebook cells executed successfully without errors!")
except Exception as e:
    print(f"✗ Execution error: {e}")
    raise

with open(NOTEBOOK_PATH, "w", encoding="utf-8") as f:
    nbformat.write(nb, f)

print(f"✓ Saved fully-executed notebook with embedded plots to: {NOTEBOOK_PATH}")

