#!/data/data/com.termux/files/usr/bin/sh
# Supports runsv versions with and without a PID argument.
exec "${PREFIX:-/data/data/com.termux/files/usr}/bin/python" "$HOME/kiwiki-infra/tcg_service_control.py" "$@"
