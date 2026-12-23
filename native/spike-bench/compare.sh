#!/usr/bin/env bash
# Alternates shells so drift (thermal, background load) hits both. Runs must not overlap.
# Usage: compare.sh <runs> <tauriBinary> <electronBinary> <rigDir>
set -u
cd "$(dirname "$0")"
for _ in $(seq "$1"); do
  timeout 90 node run.mjs electron "$3" "$4/profile-electron" "$4/seed-3101.json" "$4/reports.jsonl" 2>/dev/null | tail -1
  sleep 1
  timeout 90 node run.mjs tauri "$2" "$4/profile-tauri" "$4/seed-3101.json" "$4/reports.jsonl" 2>/dev/null | tail -1
  sleep 1
done
