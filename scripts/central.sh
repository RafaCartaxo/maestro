#!/usr/bin/env bash
# Launch the built checkout CLI, or the installed one, without tying the board to this shell.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
board=$(realpath "${CENTRAL_BOARD:-.maestro/central.json}")
unit=${CENTRAL_UNIT:-maestro-central}
endpoint="${CENTRAL_ENDPOINT:-$board.endpoint}"
cli=${CENTRAL_CLI:-$PWD/dist/cli/maestro-cli.js}
if [[ -z "${CENTRAL_CLI:-}" && ! -f "$cli" ]]; then
	cli=/opt/Maestro/resources/maestro-cli.js
fi
if [[ ! -f "$cli" ]]; then
	echo "CLI do Maestro não encontrada: $cli" >&2
	exit 1
fi
if ! systemctl --user is-active --quiet "$unit.service"; then
	args=()
	if [[ -n "${MAESTRO_USER_DATA:-}" ]]; then
		args+=(--setenv="MAESTRO_USER_DATA=$MAESTRO_USER_DATA")
	fi
	systemd-run --user --quiet --collect --unit="$unit" --working-directory="$PWD" \
		--property=Restart=on-failure --property=RestartSec=3 --property=UMask=0077 \
		"${args[@]}" "$(node -p 'process.execPath')" "$cli" operations --board "$board" --serve --endpoint "$endpoint"
fi
for i in {1..30}; do
	if [[ -f "$endpoint" && ! -L "$endpoint" ]] &&
		url=$(jq -er --arg board "$board" 'select(.board==$board) | .url' "$endpoint") &&
		[[ "$url" =~ ^http://127\.0\.0\.1:[0-9]+/[a-f0-9-]{36}/$ ]] &&
		curl --noproxy '*' -fs --max-time 3 "$url" | grep 'id="focus"' >/dev/null &&
		curl --noproxy '*' -fs --max-time 20 "${url}data" | jq -e '.projects | length>0 and all(.[]; .context.groupId==.groupId)' >/dev/null; then
		if [[ "${1:-}" == --open ]]; then
			node "$cli" open-browser "$url" --agent "${CENTRAL_AGENT:?Defina CENTRAL_AGENT}" --background --json >/dev/null
		fi
		echo 'Central disponível. Página e dados conferidos.'
		exit 0
	fi
	sleep 0.3
done
echo "Central indisponível. Confira systemctl --user status $unit e a versão da CLI." >&2
exit 1
