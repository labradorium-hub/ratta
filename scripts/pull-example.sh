#!/usr/bin/env bash
# Example HUB-pull of a remote device's Claude Code history over SSH (nothing
# installed on the device). Adjust HOST/paths; see docs/deploy-hub.md. The fuller
# Windows/Mac variants are kept as *.example scripts alongside this.
set -euo pipefail
HOST="${RATTA_PULL_HOST:-user@device}"
STAGE="${RATTA_PULL_STAGE:-$HOME/.ratta-collector/pull}"
mkdir -p "$STAGE"
PS='$cp=Join-Path $env:USERPROFILE ".claude/projects"; if(-not(Test-Path $cp)){"[]";return}; $out=@(); Get-ChildItem -Path $cp -Recurse -Filter *.jsonl | ForEach-Object {$rel=$_.FullName.Substring($cp.Length+1); $out+=[pscustomobject]@{rel=$rel;b64=[Convert]::ToBase64String([IO.File]::ReadAllBytes($_.FullName))}}; ConvertTo-Json -Compress -InputObject $out'
ENC="$(printf %s "$PS" | iconv -f UTF-8 -t UTF-16LE | base64 | tr -d '\n')"
ssh -o BatchMode=yes "$HOST" "powershell -NoProfile -EncodedCommand $ENC" 2>/dev/null | tr -d '\r' | tail -1 \
  | STAGE="$STAGE" node -e 'const fs=require("fs"),p=require("path");let a=[];try{a=JSON.parse(fs.readFileSync(0,"utf8"))}catch{}if(!Array.isArray(a))a=a?[a]:[];for(const f of a){const q=p.join(process.env.STAGE,".claude","projects",String(f.rel).replace(/\\/g,"/"));fs.mkdirSync(p.dirname(q),{recursive:true});fs.writeFileSync(q,Buffer.from(f.b64,"base64"))}console.log("staged",a.length)'
cd "$(dirname "$0")/.."; node bin/ratta.js ingest claude --claude-root "$STAGE"
