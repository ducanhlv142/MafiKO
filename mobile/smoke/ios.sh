#!/usr/bin/env bash
# Run the simulator test build twice (the second time after closing it) and check the recorded results.
set -euo pipefail
app=$1; shots=$2; id=vn.kuvko.mafiko; mkdir -p "$shots"
device=$(xcrun simctl list devices available -j | node -e 'const d=Object.entries(JSON.parse(require("fs").readFileSync(0)).devices).filter(([k])=>k.includes("iOS")).sort(([a],[b])=>a.localeCompare(b,"en",{numeric:true})).flatMap(([k,v])=>v.map(x=>({...x,k}))).filter(x=>x.name.startsWith("iPhone")).at(-1);console.error(d.name,d.k);console.log(d.udid)')
xcrun simctl boot "$device"; xcrun simctl bootstatus "$device" -b > /dev/null
for phase in 1 2 3 4; do
  if [ $phase = 1 ]; then xcrun simctl install "$device" "$app/simulator/MafiKO.app"; fi
  if [ $phase = 3 ]; then xcrun simctl uninstall "$device" "$id"; xcrun simctl install "$device" "$app/simulator-signin/MafiKO.app"; fi
  SIMCTL_CHILD_SMOKE_PHASE=$phase xcrun simctl launch --terminate-running-process "$device" "$id"
  result="$(xcrun simctl get_app_container "$device" "$id" data)/Documents/smoke-$phase.json"
  last=0
  for _ in $(seq 200); do
    count=$(node -e 'try{const r=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(r.done?-1:r.results.length)}catch{console.log(0)}' "$result")
    if [ "$count" != "$last" ]; then xcrun simctl io "$device" screenshot "$shots/ios-$phase-$count.png" > /dev/null 2>&1 || true; last=$count; fi
    [ "$count" = -1 ] && break
    sleep 1
  done
  cp "$result" "$shots/ios-smoke-$phase.json" || { xcrun simctl io "$device" screenshot "$shots/ios-failure.png"; exit 1; }
  sleep 1
  xcrun simctl terminate "$device" "$id" || true
done
node -e 'let bad=0;for(const p of [1,2,3,4]){const r=JSON.parse(require("fs").readFileSync(process.argv[1]+"/ios-smoke-"+p+".json"));for(const s of r.results){console.log((s.ok?"PASS ":"FAIL ")+s.step+": "+s.value);bad+=!s.ok}if(!r.done){console.log("Phase "+p+" did not finish");bad++}if(p===2&&!r.results.some(s=>s.step==="native save")){console.log("FAIL native save missing");bad++}}if(bad)process.exit(1);console.log("iOS smoke PASS.")' "$shots"
