#!/usr/bin/env bash
set -euo pipefail

: "${API:?Set API=https://...}"
: "${ADMIN_MOBILE:?Set ADMIN_MOBILE=...}"
: "${ADMIN_PASSWORD:?Set ADMIN_PASSWORD=...}"

PASS=0
FAIL=0

check() {
  local label="$1" cond="$2"
  if eval "$cond"; then
    echo "PASS  $label"
    PASS=$((PASS + 1))
  else
    echo "FAIL  $label"
    FAIL=$((FAIL + 1))
  fi
}

req() {
  local method="$1" path="$2" token="${3:-}" body="${4:-}"
  local hdrs=(-H "content-type: application/json")
  [[ -n "$token" ]] && hdrs+=(-H "authorization: Bearer $token")
  if [[ -n "$body" ]]; then
    curl -s -w "\n%{http_code}" -X "$method" "${API}${path}" "${hdrs[@]}" -d "$body"
  else
    curl -s -w "\n%{http_code}" -X "$method" "${API}${path}" "${hdrs[@]}"
  fi
}

split_res() {
  RES_CODE=$(echo "$1" | tail -n1)
  RES_BODY=$(echo "$1" | sed '$d')
}

echo "== Login & Trap 1: No Duplicate account =="
M1="91$(date +%s | tail -c 9)"
split_res "$(req POST /auth/register "" "{\"name\":\"Test User 1\",\"mobile\":\"$M1\",\"password\":\"Passw0rd!\"}")"
check "register new member" '[[ "$RES_CODE" == "201" ]]'
T1=$(echo "$RES_BODY" | jq -r '.token')

split_res "$(req POST /auth/register "" "{\"name\":\"Test User 1\",\"mobile\":\"$M1\",\"password\":\"Passw0rd!\"}")"
check "same mobile again is blocked" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req POST /auth/login "" "{\"mobile\":\"$M1\",\"password\":\"WrongPass1\"}")"
check "wrong password" '[[ "$RES_CODE" == "401" ]]'

split_res "$(req POST /auth/login "" "{\"mobile\":\"$ADMIN_MOBILE\",\"password\":\"$ADMIN_PASSWORD\"}")"
check "admin login" '[[ "$RES_CODE" == "200" ]]'
ADMIN_TOKEN=$(echo "$RES_BODY" | jq -r '.token')

echo "== Trap 5: Search + Pagination + Upload =="
split_res "$(req GET "/books?page=1" "$T1")"
check "page 1 of books" '[[ "$RES_CODE" == "200" ]]'
check "10 books per page" '[[ $(echo "$RES_BODY" | jq ".items | length") -eq 10 ]]'
check "200+ books seeded" '[[ $(echo "$RES_BODY" | jq ".total") -ge 200 ]]'

split_res "$(req GET "/books?q=Algorithm" "$T1")"
check "search by title" '[[ $(echo "$RES_BODY" | jq ".total") -ge 1 ]]'

split_res "$(req POST /books "$ADMIN_TOKEN" '{"title":"Single Copy Demo Book","author":"Asha Kulkarni","category":"Fiction","totalCopies":1}')"
check "admin adds a 1-copy test book" '[[ "$RES_CODE" == "201" ]]'
BOOK1=$(echo "$RES_BODY" | jq -r '.book.bookId')

split_res "$(req GET "/books?category=Fiction&q=Single+Copy+Demo+Book" "$T1")"
check "filter by category" '[[ $(echo "$RES_BODY" | jq ".total") -eq 1 ]]'

split_res "$(req POST /loans "$T1" "{\"bookId\":\"$BOOK1\"}")"
check "borrow before ID proof" '[[ "$RES_CODE" == "400" ]]'

split_res "$(req POST /uploads/id-proof "$T1" '{"contentType":"image/png","size":1024}')"
check "PNG type rejected" '[[ "$RES_CODE" == "400" ]]'

split_res "$(req POST /uploads/id-proof "$T1" '{"contentType":"application/pdf","size":3145728}')"
check "3 MB rejected" '[[ "$RES_CODE" == "400" ]]'

split_res "$(req POST /uploads/id-proof "$T1" '{"contentType":"image/jpeg","size":1024}')"
U_URL=$(echo "$RES_BODY" | jq -r '.url')
U_KEY=$(echo "$RES_BODY" | jq -r '.key')
FIELDS=$(echo "$RES_BODY" | jq -r '.fields | to_entries | map("-F \"" + .key + "=" + .value + "\"") | join(" ")')
TMP_JPG=$(mktemp /tmp/idXXXXXX.jpg)
printf '\xff\xd8\xff\xe0test-jpeg-content\xff\xd9' > "$TMP_JPG"
S3_CODE=$(eval "curl -s -o /dev/null -w \"%{http_code}\" -X POST \"$U_URL\" $FIELDS -F \"file=@$TMP_JPG;type=image/jpeg\"")
rm -f "$TMP_JPG"
split_res "$(req PUT /me/id-proof "$T1" "{\"key\":\"$U_KEY\"}")"
check "JPG upload to S3" '[[ "$S3_CODE" == "204" && "$RES_CODE" == "200" ]]'

echo "== Trap 1 + 2: Duplicate loan & No negative copies =="
split_res "$(req POST /loans "$T1" "{\"bookId\":\"$BOOK1\"}")"
check "borrow demo book" '[[ "$RES_CODE" == "201" ]]'
LOAN1=$(echo "$RES_BODY" | jq -r '.loan.loanId')

split_res "$(req POST /loans "$T1" "{\"bookId\":\"$BOOK1\"}")"
check "same member, same book again" '[[ "$RES_CODE" == "409" ]]'

M2="92$(date +%s | tail -c 9)"
split_res "$(req POST /auth/register "" "{\"name\":\"Test User 2\",\"mobile\":\"$M2\",\"password\":\"Passw0rd!\"}")"
T2=$(echo "$RES_BODY" | jq -r '.token')
split_res "$(req POST /uploads/id-proof "$T2" '{"contentType":"image/jpeg","size":512}')"
U_URL2=$(echo "$RES_BODY" | jq -r '.url'); U_KEY2=$(echo "$RES_BODY" | jq -r '.key')
FIELDS2=$(echo "$RES_BODY" | jq -r '.fields | to_entries | map("-F \"" + .key + "=" + .value + "\"") | join(" ")')
TMP_JPG2=$(mktemp /tmp/idXXXXXX.jpg); printf '\xff\xd8\xff\xe0test\xff\xd9' > "$TMP_JPG2"
eval "curl -s -o /dev/null -X POST \"$U_URL2\" $FIELDS2 -F \"file=@$TMP_JPG2;type=image/jpeg\""
rm -f "$TMP_JPG2"
req PUT /me/id-proof "$T2" "{\"key\":\"$U_KEY2\"}" > /dev/null

split_res "$(req POST /loans "$T2" "{\"bookId\":\"$BOOK1\"}")"
check "last copy gone -> No Copies" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req GET "/books/$BOOK1" "$T1")"
check "copies never below 0" '[[ $(echo "$RES_BODY" | jq ".book.availableCopies") -eq 0 ]]'

split_res "$(req POST /books "$ADMIN_TOKEN" '{"title":"Two Copy Test","author":"Author","category":"Science","totalCopies":2}')"
check "admin adds a 2-copy book" '[[ "$RES_CODE" == "201" ]]'
BOOK2=$(echo "$RES_BODY" | jq -r '.book.bookId')
req POST /loans "$T1" "{\"bookId\":\"$BOOK2\"}" > /dev/null
split_res "$(req POST /loans "$T2" "{\"bookId\":\"$BOOK2\"}")"
LOAN2=$(echo "$RES_BODY" | jq -r '.loan.loanId')

split_res "$(req PUT "/books/$BOOK2" "$ADMIN_TOKEN" '{"title":"Two Copy Test","author":"Author","category":"Science","totalCopies":1}')"
check "total copies below on-loan (2)" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req DELETE "/books/$BOOK2" "$ADMIN_TOKEN")"
check "delete while on loan" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req PATCH "/loans/$LOAN2" "$T2" '{"status":"CANCELLED"}')"
check "member cancels own request" '[[ "$RES_CODE" == "200" ]]'

# Cancel T1's loan on BOOK2 too so both copies return
T1_LOAN2=$(req GET /loans/mine "$T1" | sed '$d' | jq -r ".items[] | select(.bookId==\"$BOOK2\") | .loanId")
req PATCH "/loans/$T1_LOAN2" "$T1" '{"status":"CANCELLED"}' > /dev/null
split_res "$(req DELETE "/books/$BOOK2" "$ADMIN_TOKEN")"
check "delete once all copies back" '[[ "$RES_CODE" == "200" ]]'

echo "== Trap 3: Role check =="
split_res "$(req GET /loans "$T1")"
check "member calls admin API" '[[ "$RES_CODE" == "403" ]]'

split_res "$(req POST /books "$T1" '{"title":"Hack","author":"Hacker","category":"Fiction","totalCopies":1}')"
check "member creates a book" '[[ "$RES_CODE" == "403" ]]'

split_res "$(req GET /books "")"
check "no token at all" '[[ "$RES_CODE" == "401" ]]'

echo "== Trap 4: Status flow =="
split_res "$(req PATCH "/loans/$LOAN1" "$ADMIN_TOKEN" '{"status":"ISSUED"}')"
check "jump REQUESTED -> ISSUED" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$ADMIN_TOKEN" '{"status":"APPROVED"}')"
check "REQUESTED -> APPROVED" '[[ "$RES_CODE" == "200" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$T1" '{"status":"ISSUED"}')"
check "member cannot approve/issue" '[[ "$RES_CODE" == "403" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$ADMIN_TOKEN" '{"status":"ISSUED"}')"
check "APPROVED -> ISSUED" '[[ "$RES_CODE" == "200" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$T1" '{"status":"CANCELLED"}')"
check "cancel after issue" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$ADMIN_TOKEN" '{"status":"RETURNED"}')"
check "ISSUED -> RETURNED" '[[ "$RES_CODE" == "200" ]]'

split_res "$(req PATCH "/loans/$LOAN1" "$ADMIN_TOKEN" '{"status":"CANCELLED"}')"
check "RETURNED is final" '[[ "$RES_CODE" == "409" ]]'

split_res "$(req GET "/books/$BOOK1" "$T1")"
check "copy back on shelf" '[[ $(echo "$RES_BODY" | jq ".book.availableCopies") -eq 1 ]]'

echo "== Race test: 5 members click Borrow on the last copy at the same time =="
TOKENS=()
for i in 1 2 3 4 5; do
  M="9${i}$(date +%s | tail -c 9)"
  TOK=$(req POST /auth/register "" "{\"name\":\"Racer $i\",\"mobile\":\"$M\",\"password\":\"Passw0rd!\"}" | sed '$d' | jq -r '.token')
  UP=$(req POST /uploads/id-proof "$TOK" '{"contentType":"image/jpeg","size":512}' | sed '$d')
  U_U=$(echo "$UP" | jq -r '.url'); U_K=$(echo "$UP" | jq -r '.key')
  F=$(echo "$UP" | jq -r '.fields | to_entries | map("-F \"" + .key + "=" + .value + "\"") | join(" ")')
  TF=$(mktemp /tmp/rXXXXXX.jpg); printf '\xff\xd8\xff\xe0racer\xff\xd9' > "$TF"
  eval "curl -s -o /dev/null -X POST \"$U_U\" $F -F \"file=@$TF;type=image/jpeg\""
  rm -f "$TF"
  req PUT /me/id-proof "$TOK" "{\"key\":\"$U_K\"}" > /dev/null
  TOKENS+=("$TOK")
done

TMP_CODES=$(mktemp)
for TOK in "${TOKENS[@]}"; do
  (
    C=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${API}/loans" \
      -H "content-type: application/json" -H "authorization: Bearer $TOK" \
      -d "{\"bookId\":\"$BOOK1\"}")
    echo "$C" >> "$TMP_CODES"
  ) &
done
wait

SUCCESS_COUNT=$(grep -c "^201$" "$TMP_CODES" || true)
rm -f "$TMP_CODES"
check "exactly one 201" '[[ "$SUCCESS_COUNT" -eq 1 ]]'

split_res "$(req GET "/books/$BOOK1" "$T1")"
check "copies still not negative" '[[ $(echo "$RES_BODY" | jq ".book.availableCopies") -eq 0 ]]'

# Cleanup: cancel the winning race loan and delete BOOK1
WIN_LOAN=$(req GET "/loans?status=REQUESTED" "$ADMIN_TOKEN" | sed '$d' | jq -r ".items[] | select(.bookId==\"$BOOK1\") | .loanId")
[[ -n "$WIN_LOAN" ]] && req PATCH "/loans/$WIN_LOAN" "$ADMIN_TOKEN" '{"status":"CANCELLED"}' > /dev/null
split_res "$(req DELETE "/books/$BOOK1" "$ADMIN_TOKEN")"
check "cleanup: test book deleted" '[[ "$RES_CODE" == "200" ]]'

echo ""
echo "Passed: $PASS  Failed: $FAIL"
[[ "$FAIL" -eq 0 ]]