#!/usr/bin/env bash
set -euo pipefail

# Vouchwire Production Worker Egress Firewall (M8-B Revision 8)
# Governs ONLY traffic traversing the Docker worker-egress-net bridge via DOCKER-USER.
# Never flushes DOCKER-USER. Installs/updates dedicated VOUCHWIRE-WORKER-EGRESS and
# VOUCHWIRE-WORKER-INGRESS chains for IPv4 (iptables) and IPv6 (ip6tables).
#
# Usage:
#   VOUCHWIRE_PUBLIC_DNS_SERVERS="1.1.1.1,9.9.9.9" ./vouchwire-egress.sh apply
#   ./vouchwire-egress.sh --remove

ACTION="${1:-apply}"
NETWORK_NAME="${VOUCHWIRE_EGRESS_NETWORK:-}"
PUBLIC_DNS_RAW="${VOUCHWIRE_PUBLIC_DNS_SERVERS:-}"
PRIVATE_DNS_RAW="${VOUCHWIRE_PRIVATE_DNS_SERVERS:-}"

EGRESS_CHAIN="VOUCHWIRE-WORKER-EGRESS"
INGRESS_CHAIN="VOUCHWIRE-WORKER-INGRESS"

# --- BEGIN IANA & CONSERVATIVE PROHIBITED IPV4 CIDRS ---
PROHIBITED_IPV4_CIDRS=(
  "0.0.0.0/8"
  "0.0.0.0/32"
  "10.0.0.0/8"
  "100.64.0.0/10"
  "127.0.0.0/8"
  "169.254.0.0/16"
  "172.16.0.0/12"
  "192.0.0.0/24"
  "192.0.0.0/29"
  "192.0.0.8/32"
  "192.0.0.170/32"
  "192.0.0.171/32"
  "192.0.2.0/24"
  "192.31.196.0/24"
  "192.52.193.0/24"
  "192.88.99.0/24"
  "192.88.99.2/32"
  "192.168.0.0/16"
  "192.175.48.0/24"
  "198.18.0.0/15"
  "198.51.100.0/24"
  "203.0.113.0/24"
  "224.0.0.0/4"
  "240.0.0.0/4"
  "255.255.255.255/32"
)
# --- END IANA & CONSERVATIVE PROHIBITED IPV4 CIDRS ---

# --- BEGIN IANA & CONSERVATIVE PROHIBITED IPV6 CIDRS ---
PROHIBITED_IPV6_CIDRS=(
  "::1/128"
  "::/128"
  "::ffff:0:0/96"
  "64:ff9b::/96"
  "64:ff9b:1::/48"
  "100::/64"
  "100:0:0:1::/64"
  "2001::/23"
  "2001::/32"
  "2001:2::/48"
  "2001:10::/28"
  "2001:db8::/32"
  "2002::/16"
  "2620:4f:8000::/48"
  "3fff::/20"
  "5f00::/16"
  "fc00::/7"
  "fd00:ec2::254/128"
  "fe80::/10"
  "ff00::/8"
)
# --- END IANA & CONSERVATIVE PROHIBITED IPV6 CIDRS ---

log() {
  printf '[vouchwire-egress] %s\n' "$*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

check_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    die "Must run as root to manage DOCKER-USER firewall chains."
  fi
}

resolve_egress_network() {
  if [[ -n "$NETWORK_NAME" ]]; then
    docker network inspect "$NETWORK_NAME" >/dev/null 2>&1 \
      || die "Configured VOUCHWIRE_EGRESS_NETWORK '$NETWORK_NAME' does not exist."
    printf '%s' "$NETWORK_NAME"
    return
  fi

  local candidates
  candidates="$(docker network ls --format '{{.Name}}' | grep -E '(^|_)worker-egress-net$' || true)"
  local count
  count="$(printf '%s\n' "$candidates" | grep -c . || true)"
  if [[ "$count" -eq 0 ]]; then
    die "No Docker network matching '*worker-egress-net' found. Start compose.prod.yaml or set VOUCHWIRE_EGRESS_NETWORK."
  fi
  if [[ "$count" -gt 1 ]]; then
    die "Multiple '*worker-egress-net' networks found ($candidates). Set VOUCHWIRE_EGRESS_NETWORK explicitly."
  fi
  printf '%s' "$candidates"
}

discover_bridge_iface() {
  local net="$1"
  local custom_iface
  custom_iface="$(docker network inspect "$net" --format '{{index .Options "com.docker.network.bridge.name"}}' 2>/dev/null || true)"
  if [[ -n "$custom_iface" && "$custom_iface" != "<no value>" ]]; then
    printf '%s' "$custom_iface"
    return
  fi
  local net_id
  net_id="$(docker network inspect "$net" --format '{{.Id}}')"
  printf 'br-%s' "${net_id:0:12}"
}

discover_all_docker_subnets() {
  docker network inspect $(docker network ls -q) \
    --format '{{range .IPAM.Config}}{{if .Subnet}}{{.Subnet}}{{"\n"}}{{end}}{{end}}' 2>/dev/null \
    | grep -E '.' | sort -u || true
}

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

is_ipv4() {
  [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]
}

is_ipv6() {
  [[ "$1" == *:* ]]
}

remove_chain_refs() {
  local ipt="$1"
  local chain="$2"
  while "$ipt" -S DOCKER-USER 2>/dev/null | grep -q -- "-j ${chain}\b"; do
    local rule
    rule="$("$ipt" -S DOCKER-USER | grep -- "-j ${chain}\b" | head -n1 | sed 's/^-A /-D /')"
    # shellcheck disable=SC2086
    "$ipt" $rule
  done
}

teardown_family() {
  local ipt="$1"
  if ! command -v "$ipt" >/dev/null 2>&1; then
    return 0
  fi
  remove_chain_refs "$ipt" "$EGRESS_CHAIN" || true
  remove_chain_refs "$ipt" "$INGRESS_CHAIN" || true
  "$ipt" -F "$EGRESS_CHAIN" 2>/dev/null || true
  "$ipt" -X "$EGRESS_CHAIN" 2>/dev/null || true
  "$ipt" -F "$INGRESS_CHAIN" 2>/dev/null || true
  "$ipt" -X "$INGRESS_CHAIN" 2>/dev/null || true
}

ensure_docker_user_chain() {
  local ipt="$1"
  "$ipt" -L DOCKER-USER -n >/dev/null 2>&1 \
    || die "$ipt does not have a DOCKER-USER chain. Ensure Docker is running and uses iptables/iptables-nft."
}

apply_family() {
  local ipt="$1"
  local family="$2"
  local bridge_iface="$3"
  shift 3
  local -a prohibited_cidrs=("$@")

  ensure_docker_user_chain "$ipt"

  # Prepare clean dedicated chains before attaching to DOCKER-USER
  "$ipt" -F "$EGRESS_CHAIN" 2>/dev/null || "$ipt" -N "$EGRESS_CHAIN"
  "$ipt" -F "$INGRESS_CHAIN" 2>/dev/null || "$ipt" -N "$INGRESS_CHAIN"

  # --- VOUCHWIRE-WORKER-INGRESS (Inbound to worker-egress-net) ---
  # 1. Drop prohibited source CIDRs first (no established bypass for prohibited sources)
  for cidr in "${prohibited_cidrs[@]}"; do
    "$ipt" -A "$INGRESS_CHAIN" -s "$cidr" -j DROP
  done
  # 2. Permit return traffic for worker-initiated outbound flows
  "$ipt" -A "$INGRESS_CHAIN" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  # 3. Drop all unsolicited inbound traffic into worker-egress-net
  "$ipt" -A "$INGRESS_CHAIN" -j DROP

  # --- VOUCHWIRE-WORKER-EGRESS (Outbound from worker-egress-net) ---
  # NOTE: Intentionally NO generic ESTABLISHED,RELATED RETURN rule here.
  # Every outbound packet is checked against prohibited destinations and allowed protocols.
  # 1. Permit explicitly authorized private DNS resolvers (if configured) on UDP/TCP 53
  for ip in "${PRIVATE_DNS_LIST[@]}"; do
    if [[ "$family" == "v4" ]] && is_ipv4 "$ip"; then
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/32" -p udp --dport 53 -j ACCEPT
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/32" -p tcp --dport 53 -j ACCEPT
    elif [[ "$family" == "v6" ]] && is_ipv6 "$ip"; then
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/128" -p udp --dport 53 -j ACCEPT
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/128" -p tcp --dport 53 -j ACCEPT
    fi
  done

  # 2. Drop all prohibited destinations (IANA non-globally-reachable, conservative, multicast, Docker subnets)
  for cidr in "${prohibited_cidrs[@]}"; do
    "$ipt" -A "$EGRESS_CHAIN" -d "$cidr" -j DROP
  done
  for subnet in "${DOCKER_SUBNETS[@]}"; do
    if [[ "$family" == "v4" && "$subnet" != *:* ]]; then
      "$ipt" -A "$EGRESS_CHAIN" -d "$subnet" -j DROP
    elif [[ "$family" == "v6" && "$subnet" == *:* ]]; then
      "$ipt" -A "$EGRESS_CHAIN" -d "$subnet" -j DROP
    fi
  done

  # 3. Permit explicitly configured public DNS resolvers on UDP/TCP 53
  for ip in "${PUBLIC_DNS_LIST[@]}"; do
    if [[ "$family" == "v4" ]] && is_ipv4 "$ip"; then
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/32" -p udp --dport 53 -j ACCEPT
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/32" -p tcp --dport 53 -j ACCEPT
    elif [[ "$family" == "v6" ]] && is_ipv6 "$ip"; then
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/128" -p udp --dport 53 -j ACCEPT
      "$ipt" -A "$EGRESS_CHAIN" -d "${ip}/128" -p tcp --dport 53 -j ACCEPT
    fi
  done

  # 4. Permit public TCP 443 HTTPS webhook egress
  "$ipt" -A "$EGRESS_CHAIN" -p tcp --dport 443 -j ACCEPT

  # 5. Drop all other outbound egress traffic (HTTP/80, SSH/22, arbitrary ports, ICMP, etc.)
  "$ipt" -A "$EGRESS_CHAIN" -j DROP

  # Attach idempotently at the top of DOCKER-USER without flushing existing Docker/host rules
  remove_chain_refs "$ipt" "$EGRESS_CHAIN"
  remove_chain_refs "$ipt" "$INGRESS_CHAIN"
  "$ipt" -I DOCKER-USER 1 -o "$bridge_iface" -j "$INGRESS_CHAIN"
  "$ipt" -I DOCKER-USER 1 -i "$bridge_iface" -j "$EGRESS_CHAIN"
}

main() {
  check_root
  require_cmd iptables
  require_cmd ip6tables

  if [[ "$ACTION" == "--remove" || "$ACTION" == "remove" ]]; then
    teardown_family iptables
    teardown_family ip6tables
    log "Removed Vouchwire worker egress/ingress rules from DOCKER-USER."
    exit 0
  fi

  if [[ "$ACTION" != "apply" ]]; then
    die "Unsupported action '$ACTION'. Use 'apply' or '--remove'."
  fi

  require_cmd docker

  PUBLIC_DNS_LIST=()
  if [[ -n "$PUBLIC_DNS_RAW" ]]; then
    IFS=',' read -r -a _pub_parts <<< "$PUBLIC_DNS_RAW"
    for raw in "${_pub_parts[@]}"; do
      local ip
      ip="$(trim "$raw")"
      [[ -n "$ip" ]] || continue
      if ! is_ipv4 "$ip" && ! is_ipv6 "$ip"; then
        die "Invalid IP in VOUCHWIRE_PUBLIC_DNS_SERVERS: '$ip'"
      fi
      PUBLIC_DNS_LIST+=("$ip")
    done
  fi

  PRIVATE_DNS_LIST=()
  if [[ -n "$PRIVATE_DNS_RAW" ]]; then
    IFS=',' read -r -a _priv_parts <<< "$PRIVATE_DNS_RAW"
    for raw in "${_priv_parts[@]}"; do
      local ip
      ip="$(trim "$raw")"
      [[ -n "$ip" ]] || continue
      if ! is_ipv4 "$ip" && ! is_ipv6 "$ip"; then
        die "Invalid IP in VOUCHWIRE_PRIVATE_DNS_SERVERS: '$ip'"
      fi
      PRIVATE_DNS_LIST+=("$ip")
    done
  fi

  if [[ "${#PUBLIC_DNS_LIST[@]}" -eq 0 && "${#PRIVATE_DNS_LIST[@]}" -eq 0 ]]; then
    die "Fail-closed: at least one resolver IP must be set in VOUCHWIRE_PUBLIC_DNS_SERVERS (or VOUCHWIRE_PRIVATE_DNS_SERVERS)."
  fi

  local net bridge_iface
  net="$(resolve_egress_network)"
  bridge_iface="$(discover_bridge_iface "$net")"
  [[ -n "$bridge_iface" ]] || die "Failed to resolve bridge interface for network '$net'."

  mapfile -t DOCKER_SUBNETS < <(discover_all_docker_subnets)

  log "Applying egress firewall on network='$net' bridge='$bridge_iface' (public_dns=${#PUBLIC_DNS_LIST[@]}, private_dns=${#PRIVATE_DNS_LIST[@]}, docker_subnets=${#DOCKER_SUBNETS[@]})"

  apply_family iptables "v4" "$bridge_iface" "${PROHIBITED_IPV4_CIDRS[@]}"
  apply_family ip6tables "v6" "$bridge_iface" "${PROHIBITED_IPV6_CIDRS[@]}"

  log "Successfully installed Vouchwire worker egress/ingress firewall rules."
}

main "$@"
