#!/bin/bash
cd "$(dirname "$0")" || exit 1

python3 -m http.server 8765 --bind 127.0.0.1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null' EXIT INT TERM

sleep 0.4
open http://localhost:8765

wait $SERVER_PID

