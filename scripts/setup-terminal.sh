#!/usr/bin/env bash
# Source this file from a terminal before running GitHub Copilot CLI commands.

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
	echo "This script must be sourced so exports affect your current shell:"
	echo "  source scripts/setup-terminal.sh"
	exit 1
fi

export COPILOT_OTEL_ENABLED=true
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_SERVICE_NAME="${OTEL_SERVICE_NAME:-github-copilot}"
# Default is OFF. Set COPILOT_OTEL_CAPTURE_CONTENT=true explicitly in your
# shell BEFORE sourcing this script if you intentionally want to capture
# prompts/responses for a trusted, scoped debugging session.
export COPILOT_OTEL_CAPTURE_CONTENT="${COPILOT_OTEL_CAPTURE_CONTENT:-false}"

_ghcp_otel_attr_has_key() {
	local key="${1}"
	local pair pair_key

	[[ -z "${OTEL_RESOURCE_ATTRIBUTES:-}" ]] && return 1

	while IFS= read -r -d ',' pair; do
		[[ "${pair}" == *=* ]] || continue
		pair_key="${pair%%=*}"
		[[ "${pair_key}" == "${key}" ]] && return 0
	done <<<"${OTEL_RESOURCE_ATTRIBUTES},"

	return 1
}

_ghcp_otel_attr_get() {
	local key="${1}"
	local pair pair_key

	[[ -z "${OTEL_RESOURCE_ATTRIBUTES:-}" ]] && return 1

	while IFS= read -r -d ',' pair; do
		[[ "${pair}" == *=* ]] || continue
		pair_key="${pair%%=*}"
		if [[ "${pair_key}" == "${key}" ]]; then
			printf '%s\n' "${pair#*=}"
			return 0
		fi
	done <<<"${OTEL_RESOURCE_ATTRIBUTES},"

	return 1
}

_ghcp_otel_attr_value_is_valid() {
	case "${1}" in
	*[[:space:],\;]*)
		return 1
		;;
	*)
		return 0
		;;
	esac
}

_ghcp_otel_attr_append() {
	local key="${1}"
	local value="${2}"

	if _ghcp_otel_attr_has_key "${key}"; then
		return 0
	fi

	if [[ -n "${OTEL_RESOURCE_ATTRIBUTES:-}" ]]; then
		OTEL_RESOURCE_ATTRIBUTES="${OTEL_RESOURCE_ATTRIBUTES},${key}=${value}"
	else
		OTEL_RESOURCE_ATTRIBUTES="${key}=${value}"
	fi
}

_ghcp_otel_host_name="$(hostname 2>/dev/null)"
if [[ -n "${_ghcp_otel_host_name}" ]] && _ghcp_otel_attr_value_is_valid "${_ghcp_otel_host_name}"; then
	_ghcp_otel_attr_append "host.name" "${_ghcp_otel_host_name}"
else
	echo "Warning: OS hostname is empty or contains a space, comma, or semicolon; skipping host.name." >&2
fi

if [[ -n "${COPILOT_DEV_ID:-}" ]] && ! _ghcp_otel_attr_has_key "enduser.id"; then
	if _ghcp_otel_attr_value_is_valid "${COPILOT_DEV_ID}"; then
		_ghcp_otel_attr_append "enduser.id" "${COPILOT_DEV_ID}"
	else
		echo "Warning: COPILOT_DEV_ID contains a space, comma, or semicolon; skipping enduser.id." >&2
	fi
fi

if [[ -n "${COPILOT_DEV_TEAM:-}" ]] && ! _ghcp_otel_attr_has_key "team.id"; then
	if _ghcp_otel_attr_value_is_valid "${COPILOT_DEV_TEAM}"; then
		_ghcp_otel_attr_append "team.id" "${COPILOT_DEV_TEAM}"
	else
		echo "Warning: COPILOT_DEV_TEAM contains a space, comma, or semicolon; skipping team.id." >&2
	fi
fi

export OTEL_RESOURCE_ATTRIBUTES

_ghcp_otel_identity="Telemetry identity: host.name=$(_ghcp_otel_attr_get "host.name")"
if _ghcp_otel_attr_has_key "enduser.id"; then
	_ghcp_otel_identity="${_ghcp_otel_identity} enduser.id=$(_ghcp_otel_attr_get "enduser.id")"
else
	echo "Warning: COPILOT_DEV_ID is not set; telemetry will only be machine-differentiated (no developer identity)." >&2
fi
if _ghcp_otel_attr_has_key "team.id"; then
	_ghcp_otel_identity="${_ghcp_otel_identity} team.id=$(_ghcp_otel_attr_get "team.id")"
fi

echo "Copilot CLI telemetry configured for OTLP HTTP at ${OTEL_EXPORTER_OTLP_ENDPOINT}."
echo "COPILOT_OTEL_CAPTURE_CONTENT=${COPILOT_OTEL_CAPTURE_CONTENT}"
echo "${_ghcp_otel_identity}"

case "${COPILOT_OTEL_CAPTURE_CONTENT}" in
true | TRUE | 1 | yes | YES)
	echo "Warning: content capture is enabled; prompts, code, paths, or secrets may be emitted." >&2
	;;
esac

unset -f _ghcp_otel_attr_has_key _ghcp_otel_attr_get _ghcp_otel_attr_value_is_valid _ghcp_otel_attr_append
unset _ghcp_otel_host_name _ghcp_otel_identity
