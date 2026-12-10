#!/usr/bin/env python3
"""Start the Vite development server"""

import subprocess
import sys
import os

# Change to the frontend directory
frontend_dir = r"C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform\frontend"

# Start vite dev server
proc = subprocess.Popen(
    [sys.executable, "-m", "vite", "--host", "127.0.0.1", "--port", "5173"],
    cwd=frontend_dir,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
)

# Print output
import time
time.sleep(5)

# Read first few lines of output
for line in proc.stdout.readlines()[:10]:
    print(line.decode('utf-8', errors='replace').strip())

# Check if server is running
proc.terminate()
proc.wait()
print("Dev server started and stopped")