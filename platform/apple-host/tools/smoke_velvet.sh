# Executed only by the public iOS integration test, on a clean simulator.
set -euo pipefail
device="$1"
app="$2"
bundle=com.mondayid.host
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
data="$(xcrun simctl get_app_container "$device" "$bundle" data)"
[[ -n "$data" ]]
diag() {
  xcrun simctl spawn "$device" log show --last 90s --style compact --predicate 'process == "MondayIDHost"' | tail -60 || true
}
trap 'diag' ERR
for phase in write read; do
  marker="$data/Library/Application Support/VelvetProbe/$phase.txt"
  test ! -f "$marker"
  launch="$(SIMCTL_CHILD_VELVET_LOCAL_PROBE="$phase" xcrun simctl launch "$device" "$bundle")"
  pid="${launch##*: }"
  [[ "$pid" =~ ^[0-9]+$ ]]
  echo "Simulator probe $phase pid $pid"
  for counter in {1..60}; do
    if [[ -f "$marker" ]]; then break; fi
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 1
  done
  test -s "$marker"
  cat "$marker"; echo
  grep -Fx "checked-$phase" "$marker"
  kill -0 "$pid"
  xcrun simctl terminate "$device" "$bundle"
done
echo "Simulator verified fresh process readback and missing-PDF refusal."
