#!/usr/bin/env bash
# End-to-end API smoke test against a running DuoFrame backend.
#   ./scripts/smoke-test.sh [base-url]        (default http://localhost:8080)
# Requires curl and python3. Exits non-zero on the first failed expectation.
set -euo pipefail

BASE="${1:-http://localhost:8080}"
API="$BASE/api"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0

token() { python3 -c 'import secrets;print(secrets.token_urlsafe(32))'; }
json() { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

# request METHOD PATH [TOKEN] [CONTENT_TYPE] [BODY|@file]  -> prints body, sets $STATUS
request() {
  local method="$1" path="$2" tok="${3:-}" ctype="${4:-}" body="${5:-}"
  local args=(-s -o "$TMP/body" -w '%{http_code}' -X "$method" "$API$path")
  [[ -n "$tok" ]] && args+=(-H "Authorization: Bearer $tok")
  [[ -n "$ctype" ]] && args+=(-H "Content-Type: $ctype")
  if [[ -n "$body" ]]; then
    if [[ "$body" == @* ]]; then args+=(--data-binary "$body"); else args+=(--data-raw "$body"); fi
  fi
  STATUS="$(curl "${args[@]}")"
  cat "$TMP/body"
}

expect() { # expect LABEL EXPECTED_STATUS [EXPECTED_CODE]
  local label="$1" want="$2" code="${3:-}"
  local got_code=""
  if [[ -n "$code" ]]; then got_code="$(json 'd.get("code","")' < "$TMP/body" 2>/dev/null || true)"; fi
  if [[ "$STATUS" != "$want" || ( -n "$code" && "$got_code" != "$code" ) ]]; then
    echo "FAIL  $label: expected $want ${code} but got $STATUS $(head -c 300 "$TMP/body")"
    exit 1
  fi
  PASS=$((PASS + 1))
  echo "ok    $label ($STATUS${code:+ $code})"
}

make_jpeg() { # make_jpeg FILE SEED  -> a small but valid JPEG via the JDK-free python fallback
  python3 - "$1" "$2" <<'PY'
import sys, struct, zlib
# Minimal PNG writer (valid image the server can decode); 360x480, solid colour from the seed.
path, seed = sys.argv[1], int(sys.argv[2])
w, h = 360, 480
r, g, b = (seed * 53) % 256, (seed * 97) % 256, (seed * 151) % 256
row = b'\x00' + bytes([r, g, b]) * w
raw = row * h
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) \
      + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
open(path, 'wb').write(png)
PY
}

HT="$(token)"; GT="$(token)"; XT="$(token)"

echo "== rooms"
request POST /rooms "" application/json "{\"displayName\":\"Asha\",\"token\":\"$HT\",\"localDate\":\"2026-12-05\"}" > /dev/null
expect "create room" 200
CODE="$(json 'd["roomCode"]' < "$TMP/body")"
echo "      room code $CODE"
request POST /rooms "" application/json "{\"displayName\":\"Asha\",\"token\":\"$HT\"}" > /dev/null
expect "create retried with same token" 200
[[ "$(json 'd["roomCode"]' < "$TMP/body")" == "$CODE" ]] || { echo "FAIL retry created a new room"; exit 1; }
request GET "/rooms/$CODE/invite" > /dev/null;                  expect "invite preview" 200
request GET "/rooms/$(tr 'A-Z' 'a-z' <<< "$CODE")/invite" > /dev/null; expect "invite preview, lower-case code" 200
request GET /rooms/ZZZZZZ/invite > /dev/null;                   expect "unknown room" 404 ROOM_NOT_FOUND
request GET "/rooms/$CODE" > /dev/null;                         expect "state without token" 401 UNAUTHORIZED
request GET "/rooms/$CODE" "$XT" > /dev/null;                   expect "state with stranger token" 401 UNAUTHORIZED
request GET "/rooms/$CODE" "$HT" > /dev/null;                   expect "state as host" 200

request POST "/rooms/$CODE/join" "" application/json "{\"displayName\":\"Ben\",\"token\":\"$GT\"}" > /dev/null
expect "guest joins" 200
[[ "$(json 'd["role"]' < "$TMP/body")" == "GUEST" ]] || { echo "FAIL guest role"; exit 1; }
request POST "/rooms/$CODE/join" "" application/json "{\"displayName\":\"Ben\",\"token\":\"$GT\"}" > /dev/null
expect "join retried with same token" 200
request POST "/rooms/$CODE/join" "" application/json "{\"displayName\":\"Asha\",\"token\":\"$HT\"}" > /dev/null
expect "host re-opens own invite link" 200
[[ "$(json 'd["role"]' < "$TMP/body")" == "HOST" ]] || { echo "FAIL host got wrong seat"; exit 1; }
request POST "/rooms/$CODE/join" "" application/json "{\"displayName\":\"Cy\",\"token\":\"$XT\"}" > /dev/null
expect "third person is rejected" 409 ROOM_FULL
request POST "/rooms/$CODE/join" "" application/json "{\"displayName\":\"   \",\"token\":\"$(token)\"}" > /dev/null
expect "blank name rejected" 400

echo "== host session"
for i in 1 2 3 4 5; do make_jpeg "$TMP/h$i.png" "$i"; make_jpeg "$TMP/g$i.png" "$((i + 10))"; done
request PUT "/rooms/$CODE/photos/1" "$GT" image/png "@$TMP/g1.png" > /dev/null; expect "guest cannot upload during host turn" 403 NOT_YOUR_TURN
request PUT "/rooms/$CODE/photos/2" "$HT" image/png "@$TMP/h2.png" > /dev/null; expect "slots must be filled in order" 409 SLOT_OUT_OF_ORDER
request PUT "/rooms/$CODE/photos/5" "$HT" image/png "@$TMP/h5.png" > /dev/null; expect "slot 5 rejected" 400 INVALID_SLOT
request PUT "/rooms/$CODE/photos/1" "$HT" image/jpeg "not an image at all" > /dev/null; expect "garbage bytes rejected" 400 INVALID_IMAGE
request PUT "/rooms/$CODE/photos/1" "$HT" text/plain "hello" > /dev/null; expect "wrong content type rejected" 415
request POST "/rooms/$CODE/submit" "$HT" > /dev/null;                           expect "cannot pass with 0 photos" 409 PHOTOS_INCOMPLETE
for i in 1 2 3 4; do
  request PUT "/rooms/$CODE/photos/$i" "$HT" image/png "@$TMP/h$i.png" > /dev/null; expect "host photo $i" 200
done
REV="$(json 'd["revision"]' < "$TMP/body")"
request PUT "/rooms/$CODE/photos/4" "$HT" image/png "@$TMP/h4.png" > /dev/null; expect "duplicate upload is a no-op" 200
[[ "$(json 'd["revision"]' < "$TMP/body")" == "$REV" ]] || { echo "FAIL duplicate upload changed the room"; exit 1; }
request PUT "/rooms/$CODE/photos/3" "$HT" image/png "@$TMP/h5.png" > /dev/null; expect "retake photo 3" 200
[[ "$(json 'd["host"]["photos"][2]["revision"]' < "$TMP/body")" == "2" ]] || { echo "FAIL retake revision"; exit 1; }
[[ "$(json 'd["host"]["photoCount"]' < "$TMP/body")" == "4" ]] || { echo "FAIL photo count after retake"; exit 1; }
request GET "/rooms/$CODE" "$GT" > /dev/null; expect "guest sees host progress" 200
[[ "$(json 'd["host"]["photoCount"]' < "$TMP/body")" == "4" && "$(json 'd["host"]["photos"]' < "$TMP/body")" == "[]" ]] \
  || { echo "FAIL guest should see the count but not the photos yet"; exit 1; }
request GET "/rooms/$CODE/photos/host/1" "$GT" > /dev/null; expect "guest cannot fetch host photo before pass" 403 PHOTO_HIDDEN
request GET "/rooms/$CODE/photos/host/1" "$HT" > /dev/null; expect "host fetches own photo" 200
request POST "/rooms/$CODE/submit" "$GT" > /dev/null;      expect "guest cannot submit during host turn" 403 NOT_YOUR_TURN
request POST "/rooms/$CODE/submit" "$HT" > /dev/null;      expect "pass to partner" 200
[[ "$(json 'd["status"]' < "$TMP/body")" == "GUEST_CAPTURING" ]] || { echo "FAIL status after pass"; exit 1; }
request POST "/rooms/$CODE/submit" "$HT" > /dev/null;      expect "pass repeated (idempotent)" 200
request PUT "/rooms/$CODE/photos/1" "$HT" image/png "@$TMP/h1.png" > /dev/null; expect "host locked after pass" 403 NOT_YOUR_TURN

echo "== guest session"
request GET "/rooms/$CODE/photos/host/2" "$GT" > /dev/null; expect "guest now sees host photos" 200
for i in 1 2 3 4; do
  request PUT "/rooms/$CODE/photos/$i" "$GT" image/png "@$TMP/g$i.png" > /dev/null; expect "guest photo $i" 200
done
request GET "/rooms/$CODE/photos/guest/1" "$HT" > /dev/null; expect "host cannot peek at guest photos" 403 PHOTO_HIDDEN
request PUT "/rooms/$CODE/strip?revision=1" "$GT" image/png "@$TMP/g1.png" > /dev/null; expect "strip before completion rejected" 409 ROOM_NOT_COMPLETED
request POST "/rooms/$CODE/submit" "$GT" > /dev/null; expect "guest finishes" 200
[[ "$(json 'd["status"]' < "$TMP/body")" == "COMPLETED" ]] || { echo "FAIL status after finish"; exit 1; }
request GET "/rooms/$CODE/photos/guest/1" "$HT" > /dev/null; expect "host sees guest photos after reveal" 200

echo "== strip"
request GET "/rooms/$CODE/strip/png" "$HT" > /dev/null; expect "no strip yet" 404 STRIP_NOT_READY
SETTINGS='{"title":"Asha & Ben","date":"2026-12-05","theme":"BLUSH","layout":"CLASSIC","filter":"NATURAL"}'
request PUT "/rooms/$CODE/strip/settings" "$HT" application/json "$SETTINGS" > /dev/null; expect "update strip settings" 200
SREV="$(json 'd["strip"]["settingsRevision"]' < "$TMP/body")"
request PUT "/rooms/$CODE/strip/settings" "$GT" application/json "$SETTINGS" > /dev/null; expect "identical settings are a no-op" 200
[[ "$(json 'd["strip"]["settingsRevision"]' < "$TMP/body")" == "$SREV" ]] || { echo "FAIL no-op settings bumped revision"; exit 1; }
python3 - "$TMP/strip.png" <<'PY'
import sys, struct, zlib
w, h = 600, 1800
row = b'\x00' + bytes([240, 228, 222]) * w
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
open(sys.argv[1], 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
    + chunk(b'IDAT', zlib.compress(row * h, 9)) + chunk(b'IEND', b''))
PY
request PUT "/rooms/$CODE/strip?revision=$((SREV - 1))" "$HT" image/png "@$TMP/strip.png" > /dev/null; expect "outdated strip rejected" 409 STRIP_OUTDATED
request PUT "/rooms/$CODE/strip?revision=$SREV" "$HT" image/png "@$TMP/strip.png" > /dev/null; expect "store strip" 200
[[ "$(json 'd["strip"]["ready"]' < "$TMP/body")" == "True" ]] || { echo "FAIL strip not ready"; exit 1; }
request PUT "/rooms/$CODE/strip?revision=$SREV" "$GT" image/png "@$TMP/strip.png" > /dev/null; expect "partner's duplicate strip ignored" 200
request GET "/rooms/$CODE/strip/png" "$GT" > "$TMP/dl.png"; expect "guest downloads PNG" 200
request GET "/rooms/$CODE/strip/jpeg" "$HT" > "$TMP/dl.jpg"; expect "host downloads JPEG" 200
file "$TMP/dl.png" "$TMP/dl.jpg" | sed 's/^/      /'
request GET "/rooms/$CODE/strip/gif" "$HT" > /dev/null; expect "unknown format" 400 INVALID_FORMAT

echo "== isolation"
OT="$(token)"
request POST /rooms "" application/json "{\"displayName\":\"Other\",\"token\":\"$OT\"}" > /dev/null; expect "second room" 200
request GET "/rooms/$CODE" "$OT" > /dev/null; expect "token of another room is forbidden" 403 ROOM_ACCESS_DENIED
request GET "/rooms/$CODE/strip/png" "$OT" > /dev/null; expect "cannot download another room's strip" 403 ROOM_ACCESS_DENIED

echo
echo "All $PASS checks passed (room $CODE)."
