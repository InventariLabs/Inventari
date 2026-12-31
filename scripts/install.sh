#!/bin/sh
# Install Inventari with one command, on a server with a domain or on a Linux
# computer at home, and update it with one.
#
#   curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- vps
#   curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- home
#   curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- home --local-ca
#   curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- update
#
# vps               A server whose domain has an A record pointing at it; Let's
#                   Encrypt issues the certificate (QUICK_DEPLOY.md). It asks for
#                   the domain, the e-mail address for the certificate, and the
#                   administrator's e-mail address and password.
# home              A computer at home, reached through Tailscale: the machine
#                   joins your tailnet and gets a certificate every browser
#                   trusts for its ts.net name, so a phone's camera works with
#                   nothing to install but the Tailscale app
#                   (docs/HOME_INSTALL.md). It asks for the administrator's
#                   e-mail address and password; Tailscale asks you to sign in.
# home --local-ca   The same computer without a Tailscale account: Caddy issues
#                   the certificate from an authority of its own for a name on
#                   the home network, and each device is told once to trust it.
# update            An installation on the published images, moved to the release
#                   this copy installs (DEPLOYMENT.md, "Updating"). It asks
#                   nothing.
#
# What an install does, each step skipped when it is already done: installs
# Docker and git when missing, fetches the release into /opt/inventari (a git
# checkout of its tag, which is what an update moves), writes .env with
# scripts/init-env.sh, downloads the release's published images, starts
# everything but the proxy, waits until the backend answers, creates the
# administrator, then starts the proxy, waits until the address answers over
# HTTPS and prints it. The proxy starts last because its certificate is
# published in public logs the moment it is issued, and an installation that
# is reachable before it has an account belongs to whoever registers first.
#
# What update does, in this order: checks the release's tag out in the
# installation's directory, stops if its compose files require a value .env
# does not give, writes the release into .env, downloads its images, builds the
# screens of installed outside modules (scripts/module.sh), takes a backup and
# sets it aside, recreates the services, migrates the database and waits until
# the address answers. No service changes before the backup.
#
# Run again on a finished installation, or on one already at its release, it
# changes nothing and says so. After a step that failed it continues from that
# step, once .env is written; until then no answer is saved, and what needs none
# (the ports, Docker, the directory) is checked before the first question.
#
# With no terminal to ask on, the answers come from options: --domain and
# --email (vps), --name (home --local-ca), --admin-email, and the password in
# the INVENTARI_ADMIN_PASSWORD environment variable.
#
# INVENTARI_DIR, INVENTARI_REPO and INVENTARI_VERSION replace the directory,
# the repository it clones and the release it installs. That is how a tree is
# tried before its release: a clone that carries the tag, and the images built
# on the machine under their ghcr.io names.
#
# The whole script is functions until the last line: piped into sh, it is read
# to the end before anything runs, so no command it starts can swallow the
# rest of it from standard input.
set -eu

# The release this copy installs. The release workflow
# (.github/workflows/release-installer.yml) writes it in when it attaches the
# script to a published release; a copy taken from the tree names none.
published_release=""

repo_default="https://github.com/InventariLabs/Inventari.git"
guide_vps="https://github.com/InventariLabs/Inventari/blob/main/QUICK_DEPLOY.md"
guide_home="https://github.com/InventariLabs/Inventari/blob/main/docs/HOME_INSTALL.md"
guide_manual="https://github.com/InventariLabs/Inventari/blob/main/DEPLOYMENT.md"
changelog="https://github.com/InventariLabs/Inventari/blob/main/CHANGELOG.md"

# Docker Compose 2.24.4 is the first that reads the !reset and !override tags
# of docker-compose.images.yml.
compose_needed="2.24.4"

# Seconds each wait gives up after.
backend_wait=900
https_wait=300
tailscale_wait=900

# The language of the person installing, read before the line below hides
# it: the first account and its organization start in it. A terminal that
# names none (C.UTF-8, as on most servers), or one not listed here, leaves it
# empty: the account then takes the browser's at the first sign-in.
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
    pl*) admin_language=pl ;;
    de*) admin_language=de ;;
    fr*) admin_language=fr ;;
    es*) admin_language=es ;;
    pt*) admin_language=pt ;;
    en*) admin_language=en ;;
    *) admin_language="" ;;
esac

# ASCII ranges in the patterns, whatever the terminal's language: the
# password rule below is the backend's, which is ASCII.
LC_ALL=C
export LC_ALL

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }

# fail <what failed> [what to do ...] — stop, saying both, and how to go on.
# asking, once set, says the questions have begun; way_back, how to leave an
# update instead of finishing it.
fail() {
    {
        printf '\nStopped: %s\n' "$1"
        shift
        for line in "$@"; do printf '%s\n' "$line"; done
        if [ -f "${dir:-}/.env" ]; then
            printf 'Then run the same command again: it continues from this step.\n'
        elif [ -n "${asking:-}" ]; then
            printf 'Then run the same command again, with the same answers: they are not saved yet.\n'
        else
            printf 'Then run the same command again.\n'
        fi
        [ -z "${way_back:-}" ] || printf '\n%s\n' "$way_back"
    } >&2
    exit 1
}

# refuse <why> [what to do ...] — stop before changing anything, where running
# the same command again would end the same way.
refuse() {
    {
        printf '\nStopped: %s\n' "$1"
        shift
        for line in "$@"; do printf '%s\n' "$line"; done
    } >&2
    exit 1
}

usage() {
    cat >&2 <<'USAGE'
usage: install.sh vps  [--domain <name>] [--email <address>] [--admin-email <address>]
       install.sh home [--admin-email <address>]
       install.sh home --local-ca [--name <name>] [--admin-email <address>]
       install.sh update

vps    a server with a domain (QUICK_DEPLOY.md)
home   a Linux computer at home, through Tailscale; --local-ca without it
       (docs/HOME_INSTALL.md)
update an installation on the published images, to this copy's release
       (DEPLOYMENT.md, "Updating")

The password comes from the INVENTARI_ADMIN_PASSWORD environment variable
when there is no terminal to ask for it on.
USAGE
    exit 2
}

parse_args() {
    mode=""
    local_ca=""
    domain=""
    cert_email=""
    admin_email=""
    local_name=""
    while [ $# -gt 0 ]; do
        case "$1" in
            vps|home|update)
                [ -z "$mode" ] || usage
                mode="$1"
                shift ;;
            --local-ca) local_ca=1; shift ;;
            --domain|--email|--admin-email|--name)
                [ $# -ge 2 ] || { say "$1 needs a value." >&2; exit 2; }
                case "$1" in
                    --domain) domain="$2" ;;
                    --email) cert_email="$2" ;;
                    --admin-email) admin_email="$2" ;;
                    --name) local_name="$2" ;;
                esac
                shift 2 ;;
            -h|--help) usage ;;
            *) say "unknown option: $1" >&2; usage ;;
        esac
    done
    [ -n "$mode" ] || usage
    if [ "$mode" = update ] && [ -n "$local_ca$domain$cert_email$admin_email$local_name" ]; then
        say "update takes no options: the installation's .env has the answers." >&2
        exit 2
    fi
    if [ -n "$local_ca" ] && [ "$mode" != home ]; then
        say "--local-ca belongs to the home install: install.sh home --local-ca" >&2
        exit 2
    fi
    if [ "$mode" = vps ] && [ -n "$local_name" ]; then
        say "--name belongs to home --local-ca; a server takes --domain." >&2
        exit 2
    fi
    if [ "$mode" = home ] && [ -n "$domain$cert_email" ]; then
        say "--domain and --email belong to the vps install." >&2
        exit 2
    fi
}

# ── Questions ───────────────────────────────────────────────────────────────
# Piped into sh, the script's standard input is the script itself, so every
# question is asked on the terminal. Each answer is read as
# `x=$(ask ...) || exit 1`: a failure inside $(...) ends only the subshell, and
# a function called after `||` runs without set -e.

have_tty() { (: </dev/tty) 2>/dev/null; }

# tell <line> — to the person answering: the terminal, or standard error.
tell() {
    if have_tty; then say "$*" >/dev/tty; else say "$*" >&2; fi
}

# ask <prompt> -> the answer on stdout
ask() {
    have_tty || refuse "There is no terminal to ask on." \
        "Give the answers as options instead (install.sh --help lists them)."
    printf '%s' "$1" >/dev/tty
    IFS= read -r answer </dev/tty || answer=""
    printf '%s' "$answer"
}

# ask_secret <prompt> -> the answer on stdout, typed without echo
ask_secret() {
    have_tty || refuse "There is no terminal to ask for the password on." \
        "Pass it in the INVENTARI_ADMIN_PASSWORD environment variable instead."
    printf '%s' "$1" >/dev/tty
    { stty -echo </dev/tty; } 2>/dev/null || true
    IFS= read -r answer </dev/tty || answer=""
    { stty echo </dev/tty; } 2>/dev/null || true
    printf '\n' >/dev/tty
    printf '%s' "$answer"
}

valid_name() {
    case "$1" in
        ""|*[!A-Za-z0-9.-]*|.*|*.|-*|*..*) return 1 ;;
        *.*) return 0 ;;
        *) return 1 ;;
    esac
}

valid_email() {
    case "$1" in
        ""|*[!A-Za-z0-9._%+@-]*|*@*@*|@*|*@|*@.*|*@*.) return 1 ;;
        *@*.*) return 0 ;;
        *) return 1 ;;
    esac
}

# password_problem <password> -> what it lacks, nothing when it will do. The
# rule create-admin applies (backend/app/schemas/user.py), checked here so a
# password it would refuse is caught before the minutes of downloading.
password_problem() {
    bytes=$(printf '%s' "$1" | wc -c)
    if [ "$bytes" -lt 8 ]; then say "at least 8 characters"; return; fi
    if [ "$bytes" -gt 72 ]; then say "at most 72 bytes"; return; fi
    case "$1" in *[a-z]*) ;; *) say "a lowercase letter"; return ;; esac
    case "$1" in *[A-Z]*) ;; *) say "an uppercase letter"; return ;; esac
    case "$1" in *[0-9]*) ;; *) say "a digit"; return ;; esac
}

ask_domain() {
    while ! valid_name "$domain"; do
        [ -z "$domain" ] || tell "A bare host name, such as inventari.example.com: no https://, no path."
        domain=$(ask "Domain this installation answers on (e.g. inventari.example.com): ") || exit 1
    done
    if command -v getent >/dev/null 2>&1 && ! getent hosts "$domain" >/dev/null 2>&1; then
        fail "$domain does not resolve to an address yet." \
            "Create an A record for it pointing at this server's address, at your domain's registrar, and wait a few minutes for it to spread."
    fi
}

ask_cert_email() {
    while ! valid_email "$cert_email"; do
        [ -z "$cert_email" ] || tell "That does not look like an e-mail address (you@example.com)."
        cert_email=$(ask "E-mail address for the certificate (Let's Encrypt writes there about it): ") || exit 1
    done
}

# The one name mDNS announces for this computer: its host name's first word.
own_local_name() { say "$(uname -n | sed 's/\..*//' | tr '[:upper:]' '[:lower:]').local"; }

ask_local_name() {
    if [ -z "$local_name" ]; then
        suggested="$(own_local_name)"
        tell "The name the household's devices will open: one the home router's DNS answers"
        tell "(inventari.home.arpa), or this computer's own .local name, which Android may"
        tell "not find. docs/HOME_INSTALL.md, \"Without Tailscale\", says how to set up either."
        local_name=$(ask "Name [$suggested]: ") || exit 1
        [ -n "$local_name" ] || local_name="$suggested"
    fi
    while :; do
        case "$local_name" in
            *.home.arpa|*.local|*.internal) ! valid_name "$local_name" || break ;;
        esac
        tell "The name must end in .home.arpa, .local or .internal: only those get a certificate from Caddy's own authority."
        local_name=$(ask "Name: ") || exit 1
    done
    domain="$local_name"
}

ask_admin() {
    while ! valid_email "$admin_email"; do
        [ -z "$admin_email" ] || tell "That does not look like an e-mail address (you@example.com)."
        if [ -n "$cert_email" ]; then
            admin_email=$(ask "Administrator's e-mail address [$cert_email]: ") || exit 1
            [ -n "$admin_email" ] || admin_email="$cert_email"
        else
            admin_email=$(ask "Administrator's e-mail address (you sign in with it): ") || exit 1
        fi
    done
    admin_password="${INVENTARI_ADMIN_PASSWORD:-}"
    if [ -n "$admin_password" ]; then
        problem=$(password_problem "$admin_password")
        [ -z "$problem" ] || refuse "The password in INVENTARI_ADMIN_PASSWORD needs $problem."
        return 0
    fi
    while :; do
        admin_password=$(ask_secret "Administrator's password (8 or more characters, with a lowercase letter, an uppercase letter and a digit): ") || exit 1
        problem=$(password_problem "$admin_password")
        if [ -n "$problem" ]; then
            tell "The password needs $problem."
            continue
        fi
        again=$(ask_secret "The same password again: ") || exit 1
        [ "$again" != "$admin_password" ] || break
        tell "The two did not match."
    done
}

# ── Privileges and tools ───────────────────────────────────────────────────

as_root() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    elif command -v sudo >/dev/null 2>&1; then
        sudo "$@"
    else
        fail "This step needs root: $*" "Run the command as root, or install sudo."
    fi
}

# Sets docker to the command that reaches the Docker daemon from here, or
# fails. A user who is not in the docker group yet (the group only applies
# from the next login) reaches it through sudo.
find_docker() {
    docker=""
    command -v docker >/dev/null 2>&1 || return 1
    if docker info >/dev/null 2>&1; then
        docker="docker"
    elif [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; then
        docker="sudo docker"
    else
        return 1
    fi
}

# version_at_least <have> <need>
version_at_least() {
    printf '%s %s\n' "$1" "$2" | awk '{
        split($1, have, "."); split($2, need, ".")
        for (i = 1; i <= 3; i++) {
            if (have[i] + 0 > need[i] + 0) exit 0
            if (have[i] + 0 < need[i] + 0) exit 1
        }
        exit 0
    }'
}

# distribution_compose -> the package that adds Compose to a Docker installed
# from the distribution's own packages, nothing when none is new enough. Ubuntu
# names it docker-compose-v2, Debian docker-compose.
distribution_compose() {
    [ "$(dpkg-query -W -f '${db:Status-Status}' docker.io 2>/dev/null)" = installed ] || return 0
    for package in docker-compose-v2 docker-compose; do
        candidate=$(apt-cache policy "$package" 2>/dev/null \
            | sed -n 's/^ *Candidate: \([0-9]*:\)\{0,1\}\([0-9.]*\).*/\2/p')
        if [ -n "$candidate" ] && version_at_least "$candidate" "$compose_needed"; then
            say "$package"
            return 0
        fi
    done
}

compose_advice() {
    package=$(distribution_compose)
    if [ -n "$package" ]; then
        say "Docker here is this system's own package, and Compose is another one. Install it with:"
        say "    sudo apt-get update && sudo apt-get install $package"
    else
        say "Docker's own packages bring it: curl -fsSL https://get.docker.com | sudo sh"
        say "That script warns that Docker is here already, then replaces its packages; running containers restart."
    fi
}

# Whether the Docker that is here will do. Changes nothing.
check_docker() {
    find_docker || fail "Docker is installed, but its service does not answer." \
        "Start it with: sudo systemctl enable --now docker"
    have=$($docker compose version --short 2>/dev/null | sed 's/^v//; s/[^0-9.].*//')
    [ -n "$have" ] || fail "Docker Compose v2 is missing." "$(compose_advice)"
    version_at_least "$have" "$compose_needed" \
        || fail "Docker Compose $have is older than $compose_needed, which this installation needs." \
            "$(compose_advice)"
}

need_docker() {
    if ! command -v docker >/dev/null 2>&1; then
        step "Installing Docker (the script Docker publishes at get.docker.com)"
        curl -fsSL https://get.docker.com -o "$tmp/get-docker.sh" \
            || fail "Docker's install script could not be downloaded." "Check this machine's connection to get.docker.com."
        as_root sh "$tmp/get-docker.sh" \
            || fail "Docker could not be installed (its installer's messages are above)." \
                "Install it by hand with: curl -fsSL https://get.docker.com | sudo sh"
    fi
    check_docker
    # Reached through sudo: the guides' later `docker compose` commands run
    # without it once the user is in the docker group, from the next login.
    if [ "$docker" = "sudo docker" ]; then
        as_root usermod -aG docker "$(id -un)"
        joined_docker_group=1
    fi
}

# Caddy cannot start on a port another program holds, and by then the
# administrator exists and half the stack runs.
check_ports() {
    if command -v ss >/dev/null 2>&1 && [ -n "$(ss -Hltn 'sport = :80 or sport = :443' 2>/dev/null)" ]; then
        fail "Ports 80 and 443 must be free for the proxy, and a program holds one of them." \
            "This shows which: sudo ss -ltnp 'sport = :80 or sport = :443'"
    fi
}

need_git() {
    command -v git >/dev/null 2>&1 && return 0
    step "Installing git"
    if command -v apt-get >/dev/null 2>&1; then
        as_root apt-get update -qq && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git
    elif command -v dnf >/dev/null 2>&1; then
        as_root dnf install -y -q git
    else
        false
    fi || fail "git could not be installed." "Install it with this system's package manager."
}

# ── A .local name ──────────────────────────────────────────────────────────

# mdns_runs — whether a service here answers mDNS (Avahi, or systemd-resolved
# with it switched on): one listens on every address, while a browser that only
# looks for devices holds the multicast address alone.
mdns_runs() {
    command -v ss >/dev/null 2>&1 || return 0
    ss -Hlun 'sport = :5353' 2>/dev/null | grep -qE '(0\.0\.0\.0|\*|\[::\]):5353'
}

# local_name_gap -> why no other device will find a .local name, and what to do
# about it; nothing when it is announced, or when the name is not .local.
local_name_gap() {
    case "$domain" in *.local) ;; *) return 0 ;; esac
    if [ "$(say "$domain" | tr '[:upper:]' '[:lower:]')" != "$(own_local_name)" ]; then
        say "This computer goes by $(own_local_name) on the home network: $domain leads"
        say "to it only if the router's DNS, or an mDNS alias you set up, says so."
    elif ! mdns_runs; then
        say "Nothing on this computer announces $domain to the home network (mDNS), so"
        say "no phone or other computer finds it. Avahi does that. Install it with"
        if command -v apt-get >/dev/null 2>&1; then
            say "    sudo apt-get install avahi-daemon"
        else
            say "this system's package manager, and start its avahi-daemon service."
        fi
    fi
}

offer_mdns() {
    gap=$(local_name_gap)
    [ -n "$gap" ] || return 0
    tell ""
    tell "$gap"
    case "$gap" in *"sudo apt-get"*) ;; *) return 0 ;; esac
    have_tty || return 0
    answer=$(ask "Install it now? [Y/n]: ") || exit 1
    case "$answer" in [Nn]*) return 0 ;; esac
    step "Installing Avahi"
    { as_root apt-get update -qq && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq avahi-daemon; } \
        || fail "Avahi could not be installed (the reason is above)." \
            "Answer n to that question to go on without it, or choose a name the router's DNS answers."
}

# ── Tailscale ──────────────────────────────────────────────────────────────

# tailscale_field <key> -> the first string of that key in `tailscale status
# --json`. BackendState and CertDomains are top-level keys that occur once.
tailscale_field() {
    tailscale status --json 2>/dev/null | tr -d '\n\r\t ' \
        | sed -n "s/.*\"$1\":\[\{0,1\}\"\([^\"]*\)\".*/\1/p"
}

need_tailscale() {
    if ! command -v tailscale >/dev/null 2>&1; then
        step "Installing Tailscale (the script Tailscale publishes at tailscale.com/install.sh)"
        curl -fsSL https://tailscale.com/install.sh -o "$tmp/tailscale.sh" \
            || fail "Tailscale's install script could not be downloaded." "Check this machine's connection to tailscale.com."
        as_root sh "$tmp/tailscale.sh" \
            || fail "Tailscale could not be installed (its installer's messages are above)." \
                "Install it by hand: https://tailscale.com/download/linux"
    fi
    if [ "$(tailscale_field BackendState)" != Running ]; then
        step "Signing this computer in to Tailscale"
        say "Open the address Tailscale prints below in any browser and sign in, or create a free account."
        say "The phones that will use Inventari sign in to the same account later."
        as_root tailscale up \
            || fail "The Tailscale sign-in did not finish." "Check that Tailscale's service runs: sudo systemctl status tailscaled"
    fi
    domain=$(tailscale_field CertDomains)
    if [ -z "$domain" ]; then
        step "Turning on HTTPS for your tailnet"
        say "Tailscale issues the certificate only once HTTPS is on for your tailnet. In a browser:"
        say "  1. open https://login.tailscale.com/admin/dns"
        say "  2. under MagicDNS, press Enable MagicDNS if it is not on yet"
        say "  3. under HTTPS Certificates, press Enable HTTPS"
        say "Waiting for it to be on (this continues by itself)..."
        waited=0
        while domain=$(tailscale_field CertDomains); [ -z "$domain" ]; do
            [ "$waited" -lt "$tailscale_wait" ] \
                || fail "HTTPS is still off for your tailnet." "Turn it on at https://login.tailscale.com/admin/dns (MagicDNS and HTTPS Certificates)."
            sleep 5
            waited=$((waited + 5))
        done
    fi
    valid_name "$domain" || fail "Tailscale names this computer '$domain', which is not a host name the installation can use."
    say "This computer is $domain on your tailnet."
}

# ── The installation ───────────────────────────────────────────────────────

dc() { (cd "$dir" && $docker compose "$@"); }

env_value() { sed -n "s/^$1=//p" "$dir/.env" | tail -n 1; }

# The route an installation took, from the name it answers on.
route_of() {
    case "$1" in
        *.ts.net) say tailscale ;;
        *.home.arpa|*.local|*.internal) say local-ca ;;
        *) say vps ;;
    esac
}

caddy_running() { dc ps --status running --services 2>/dev/null | grep -qx caddy; }

https_answers() {
    if [ "$route" = local-ca ]; then
        [ -f "$dir/inventari-root.crt" ] || return 1
        curl -sf -o /dev/null --max-time 10 --cacert "$dir/inventari-root.crt" \
            --resolve "$domain:443:127.0.0.1" "https://$domain/"
    else
        curl -sf -o /dev/null --max-time 10 --resolve "$domain:443:127.0.0.1" "https://$domain/"
    fi
}

check_directory() {
    [ ! -d "$dir/.git" ] || return 0
    if [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
        fail "$dir exists, is not empty and holds no installation." \
            "Move it away, or empty it, if nothing in it is needed."
    fi
}

# git in the installation's directory, which may be another account's.
dir_git() { git -c safe.directory='*' -C "$dir" "$@"; }

# Not a clone of the tag: git warns that an annotated one "is not a commit". Each
# command can run again over an interrupted one; the index is written last.
fetch_release() {
    if [ -f "$dir/.git/index" ]; then
        say "$dir already holds the files of a release; they stay as they are."
        return 0
    fi
    step "Fetching Inventari $version into $dir"
    check_directory
    if ! mkdir -p "$dir" 2>/dev/null || [ ! -w "$dir" ]; then
        as_root mkdir -p "$dir"
        as_root chown "$(id -u):$(id -g)" "$dir"
    fi
    { git init --quiet "$dir" \
        && { dir_git remote add origin "$repo" 2>/dev/null || dir_git remote set-url origin "$repo"; } \
        && dir_git fetch --quiet --tags origin \
        && dir_git -c advice.detachedHead=false checkout --quiet --force "v$version"; } \
        || fail "Release $version could not be fetched from $repo." "Check this machine's connection to github.com."
    [ -f "$dir/scripts/init-env.sh" ] && [ -f "$dir/docker-compose.images.yml" ] \
        || refuse "Release $version predates this installer: it has no scripts/init-env.sh to write .env with." \
            "Install a newer release, or follow $guide_manual by hand."
}

write_env() {
    if [ -f "$dir/.env" ]; then
        say "$dir/.env is there already; it stays as it is."
        return 0
    fi
    step "Writing $dir/.env"
    sh "$dir/scripts/init-env.sh" --domain "$domain" --email "$cert_email" \
        || fail "scripts/init-env.sh could not write .env (its message is above)."
    files="docker-compose.prod.yml:docker-compose.images.yml"
    [ "$route" != tailscale ] || files="$files:docker-compose.tailscale.yml"
    {
        printf '\n# The files that make this installation (written by scripts/install.sh):\n'
        printf '# the release'\''s published images, so every docker compose command runs\n'
        printf '# here without -f.\n'
        printf 'COMPOSE_FILE=%s\n' "$files"
    } >>"$dir/.env"
}

pull_images() {
    step "Downloading the images (the first time, a few minutes)"
    # Without --ignore-pull-failures one image that fails stops the pulls of
    # all the others. With it, every image that can be downloaded is, and the
    # check below decides: an image already on the machine (a run after a lost
    # connection, a release tried before its images are published) will do.
    dc pull --ignore-pull-failures || true
    images=$(dc config --images) || fail "docker compose cannot read the installation's files (its message is above)."
    missing=""
    for image in $images; do
        # Built on this machine by scripts/module.sh, never downloaded.
        case "$image" in inventari-frontend-modules:*) continue ;; esac
        $docker image inspect "$image" >/dev/null 2>&1 || missing="$missing $image"
    done
    [ -z "$missing" ] || fail "These images could not be downloaded:$missing (Docker's message is above)." \
        "Check this machine's connection. A release's images are published within an hour of its tag; a release that new may not have them yet."
}

start_without_proxy() {
    step "Starting everything but the proxy"
    dc up -d --pull never --scale caddy=0 \
        || fail "The services could not be started (Docker's message is above)." "This shows their state: cd $dir && $docker compose ps"
}

backend_ready() { dc exec -T backend curl -sf http://localhost:8000/health/ready >/dev/null 2>&1; }

wait_for_backend() {
    step "Waiting for the backend (a start that sets up or migrates the database takes one to three minutes, more on a slow machine)"
    waited=0
    until backend_ready; do
        [ "$waited" -lt "$backend_wait" ] \
            || fail "The backend did not answer within $((backend_wait / 60)) minutes." "Its log says why: cd $dir && $docker compose logs backend"
        sleep 5
        waited=$((waited + 5))
    done
}

create_admin() {
    step "Creating the administrator"
    status=$(dc exec -T backend curl -sf http://localhost:8000/api/v1/auth/init-status) \
        || fail "The backend did not say whether an account exists." "Its log says why: cd $dir && $docker compose logs backend"
    case "$status" in
        *'"is_initialized":true'*)
            say "The installation has an account already; none is created."
            return 0 ;;
    esac
    if [ -z "${admin_password:-}" ]; then
        ask_admin
    fi
    # The password goes in on standard input, never on a command line: sudo
    # logs the commands it runs, arguments included, and a command line is
    # readable by every user of the machine while it runs.
    printf '%s\n' "$admin_password" | dc exec -T backend sh -c \
        'IFS= read -r password && exec python manage.py user create-admin ${1:+--lang "$1"} --email "$2" --password "$password"' \
        create-admin "$admin_language" "$admin_email" \
        || fail "The administrator could not be created (the reason is above)."
}

start_proxy() {
    step "Starting the proxy"
    dc up -d --pull never \
        || fail "The proxy could not be started (Docker's message is above)." \
            "Ports 80 and 443 must be free; this shows who holds them: sudo ss -ltnp 'sport = :80 or sport = :443'"
}

copy_root_certificate() {
    waited=0
    until dc cp caddy:/data/caddy/pki/authorities/local/root.crt "$dir/inventari-root.crt" >/dev/null 2>&1; do
        [ "$waited" -lt 60 ] || fail "Caddy has not made its certificate authority." "Its log says why: cd $dir && $docker compose logs caddy"
        sleep 2
        waited=$((waited + 2))
    done
    # Copied through sudo, the file is root's; the reader shares it from here.
    [ -w "$dir/inventari-root.crt" ] || as_root chown "$(id -u):$(id -g)" "$dir/inventari-root.crt"
}

wait_for_https() {
    case "$route" in
        vps) step "Waiting for the certificate from Let's Encrypt (a minute or two)" ;;
        tailscale) step "Waiting for the certificate from Tailscale" ;;
        local-ca) step "Waiting for the certificate from Caddy's own authority"; copy_root_certificate ;;
    esac
    waited=0
    until https_answers; do
        if [ "$waited" -ge "$https_wait" ]; then
            if [ "$route" = vps ]; then
                fail "https://$domain does not answer yet." \
                    "Caddy's log says why: cd $dir && $docker compose logs caddy" \
                    "Most often the A record of $domain points elsewhere, or a firewall closes ports 80 and 443 (sudo ufw allow 80,443/tcp, and the provider's own firewall)."
            fi
            fail "https://$domain does not answer yet." \
                "Caddy's log says why: cd $dir && $docker compose logs caddy"
        fi
        sleep 5
        waited=$((waited + 5))
    done
}

# ── Updating ───────────────────────────────────────────────────────────────
# .inventari-update in the installation's directory is there from the moment an
# update writes into .env until it finishes: the release it left (from), the one
# it moves to (to) and, once the backup is set aside, where (backup). The
# services are recreated only after the backup is recorded.

update_value() { sed -n "s/^$1=//p" "$dir/.inventari-update" 2>/dev/null | tail -n 1; }

record_update() {
    printf 'from=%s\nto=%s\nbackup=%s\n' "$from" "$version" "$backup" >"$dir/.inventari-update" \
        || fail "$dir/.inventari-update could not be written (the reason is above)."
}

# Sets from and backup. A backup an unfinished run recorded stands for this run
# when the new services may have touched the database since: the same update
# resumed, or a later release while the backend does not answer. A copy taken
# now would be of that database. It does not stand when .env names the old
# release again (the installation went back by hand and has been in use), nor
# when a later release finds the backend answering.
resume_update() {
    from=$(update_value from)
    backup=$(update_value backup)
    [ -n "$from" ] || from="$installed"
    [ -n "$backup" ] || return 0
    if [ "$installed" != "$from" ] \
        && { [ "$(update_value to)" = "$version" ] || ! backend_ready; }; then
        return 0
    fi
    from="$installed"
    backup=""
}

checkout_release() {
    tagged=$(git -C "$dir" rev-parse -q --verify "refs/tags/v$version^{commit}" 2>/dev/null) || tagged=""
    if [ -n "$tagged" ] && [ "$(git -C "$dir" rev-parse HEAD)" = "$tagged" ]; then
        say "$dir already holds the files of $version."
        return 0
    fi
    step "Fetching the files of $version into $dir"
    git -C "$dir" fetch --quiet --tags origin \
        || fail "Release $version could not be fetched (git's message is above)." \
            "Check this machine's connection to github.com."
    check_module_names
    git -C "$dir" -c advice.detachedHead=false checkout --quiet "v$version" \
        || fail "The files of $version could not be checked out (git's message is above)." \
            "A file of the release changed by hand can stop this: git -C $dir status shows it; move your change aside."
}

# ── Outside modules ────────────────────────────────────────────────────────

has_outside_modules() {
    case ":$(env_value COMPOSE_FILE):" in
        *:docker-compose.modules.yml:*) return 0 ;;
        *) return 1 ;;
    esac
}

# A release may ship a module under the name of an installed outside one.
check_module_names() {
    has_outside_modules || return 0
    for path in "$dir"/backend/app/modules/*/ "$dir"/frontend/src/modules/*/; do
        [ -d "$path" ] || continue
        path=${path%/}
        name=${path##*/}
        tree=${path#"$dir"/}
        [ -z "$(git -C "$dir" ls-files -- "$tree")" ] || continue
        ! git -C "$dir" cat-file -e "v$version:$tree" 2>/dev/null \
            || refuse "Release $version has a module of its own called $name, and so does this installation." \
                "Remove the outside one first; its data is kept: cd $dir && sh scripts/module.sh uninstall $name"
    done
}

env_names() { grep -oE '^[A-Z0-9_]+' "$1" | sort -u; }

# check_compose <which files> — stop where Compose cannot use them with .env.
# It refuses a missing value the files require, naming it.
check_compose() {
    dc config -q \
        || fail "docker compose cannot use $1 with $dir/.env (its message is above)." \
            "A value it calls required goes into $dir/.env; $dir/.env.production.example says what it is."
}

# .env belongs to the installation, and a release writes none of its new
# variables into it. A required one stops the update; the rest of what the
# example has and .env lacks is listed.
check_env() {
    check_compose "the files of $version"
    env_names "$dir/.env" >"$tmp/env-names"
    unset_names=$(env_names "$dir/.env.production.example" | comm -13 "$tmp/env-names" -)
    [ -n "$unset_names" ] || return 0
    say "$dir/.env.production.example names these and .env does not. None is required;"
    say "the example says what each does:"
    printf '%s\n' "$unset_names" | sed 's/^/    /'
}

set_release() {
    sed -i "s/^INVENTARI_VERSION=.*/INVENTARI_VERSION=$version/" "$dir/.env" \
        || fail "The release could not be written into $dir/.env."
}

# The backup service that is running takes it: the old release's tools on the
# old release's database, whatever the checkout holds by now. The copy leaves
# last/, which keeps only the newest run, before the recreate starts the
# service and it backs up again.
backup_before_update() {
    step "Taking a backup, the way back to $from"
    dc exec -T -e BACKUP_ONCE=true db-backup /usr/local/bin/backup.sh \
        || fail "The backup could not be taken, so no service was changed (the messages are above)." \
            "This shows the backup service: cd $dir && $docker compose logs db-backup"
    aside="backups/before-update-$from-$(date -u +%Y%m%d-%H%M%S)"
    as_root cp -a "$dir/backups/last" "$dir/$aside" \
        || fail "The backup could not be copied to $dir/$aside, so no service was changed."
    backup="$aside"
    record_update
}

way_back_text() {
    say "The backup of $from taken before the update is $dir/$backup."
    say "To go back instead, follow \"When an update fails\" in $guide_manual"
    say "with FROM=${backup#backups/}"
}

recreate() {
    step "Recreating the services on $version"
    dc up -d --force-recreate --pull never \
        || fail "The services could not be recreated (Docker's message is above)." \
            "This shows their state: cd $dir && $docker compose ps"
    step "Migrating the database"
    dc exec -T backend python manage.py db upgrade \
        || fail "The database could not be migrated (the reason is above)." \
            "The backend's log says more: cd $dir && $docker compose logs backend"
}

update() {
    [ -f "$dir/.env" ] && [ -d "$dir/.git" ] \
        || refuse "$dir holds no installation to update." \
            "Install with the vps or home line, or name the installation's directory in INVENTARI_DIR."
    # Under sudo git still checks out for another account's installation, and
    # leaves it files that account cannot replace.
    [ "$(stat -c %u "$dir/.git")" = "$(id -u)" ] \
        || refuse "$dir belongs to another account than the one running this." \
            "Run the line as the account that installed it: without sudo in front of sh, unless it was installed that way."
    case "$(env_value COMPOSE_FILE)" in
        *docker-compose.images.yml*) ;;
        *) refuse "The installation in $dir builds from source, which update does not do." \
            "Follow \"Updating\" in $guide_manual" ;;
    esac
    installed=$(env_value INVENTARI_VERSION)
    unfinished=""
    [ ! -f "$dir/.inventari-update" ] || unfinished=1
    # Unfinished at this release, unless the release is the one the unfinished
    # update left: then the installation went back to it by hand.
    if [ "$installed" = "$version" ] \
        && { [ -z "$unfinished" ] || [ "$(update_value from)" = "$version" ]; }; then
        rm -f "$dir/.inventari-update"
        say "$dir already runs Inventari $installed. Nothing was changed."
        return 0
    fi
    version_at_least "$version" "$installed" \
        || refuse "This installer is for $version, older than the $installed in $dir; an update only moves forward." \
            "Use the installer of the newest release."

    need_docker
    need_git
    domain=$(env_value DOMAIN)
    route=$(route_of "$domain")
    # Recreating starts the proxy, which must not happen on an installation
    # that never got as far as its administrator.
    if [ -z "$unfinished" ] && ! caddy_running; then
        # Compose lists nothing for files it cannot use, and an update stopped
        # at a value the new files require leaves them checked out.
        check_compose "the files in $dir"
        refuse "Inventari in $dir is not running, and an update starts from a finished, running installation." \
            "Run the line it was installed with (vps or home): it finishes or restarts it. Then update."
    fi
    resume_update

    step "Updating Inventari $from to $version"
    say "Every release on the way has its section in $changelog;"
    say "a change marked Breaking says there what it asks of you."
    [ -z "$backup" ] || way_back=$(way_back_text)
    # Asked before anything changes: the screens of outside modules are built on
    # this machine, which takes memory.
    ! has_outside_modules || sh "$dir/scripts/module.sh" memory || exit 1
    checkout_release
    check_env
    # From here .env no longer says what is running, so the record does.
    record_update
    set_release
    pull_images
    ! has_outside_modules || sh "$dir/scripts/module.sh" rebuild \
        || fail "The screens could not be built, so no service was changed (the messages are above)."
    if [ -z "$backup" ]; then
        backup_before_update
        way_back=$(way_back_text)
    else
        say "The backup taken before the services changed stays the way back: $dir/$backup"
    fi
    recreate
    wait_for_backend
    wait_for_https
    rm -f "$dir/.inventari-update"
    closing_update
}

# ── What the reader is told ────────────────────────────────────────────────

# Said again here: the build's own message is far up the log.
say_left_out_modules() {
    [ -s "$dir/.inventari-left-out" ] || return 0
    say ""
    say "The screens of these modules do not build on $version and are left out; their data is kept:"
    sed 's/^/    /' "$dir/.inventari-left-out"
    say "A newer version of one is added with: sh scripts/module.sh upgrade <address> --rev <version>"
}

closing_update() {
    printf '\nInventari %s is running at\n\n    https://%s\n\n' "$version" "$domain"
    say "It was updated from $from. The backup taken before the update is"
    say "$dir/$backup"
    say "Once the new release has run for a while, remove it:"
    say "sudo rm -r $dir/$backup"
    say "A variable you added to .env belongs in the copy you keep off this machine too."
    say_left_out_modules
    where_to_write
}

where_to_write() {
    say ""
    say "Something unclear or not working? Tell us: contact@inventari.app"
    say "and github.com/InventariLabs/Inventari/discussions"
}

closing() {
    who="${admin_email:-the administrator}"
    printf '\nInventari %s is running at\n\n    https://%s\n\n' "$(env_value INVENTARI_VERSION)" "$domain"
    case "$route" in
        vps)
            say "Open it and sign in as $who: the first screens ask what the"
            say "installation is for and name the organization." ;;
        tailscale)
            say "It answers on the devices of your tailnet, at home and away. On each phone"
            say "or computer: install Tailscale (App Store, Google Play, tailscale.com/download),"
            say "sign in with the account you just used, then open the address and sign in"
            say "as $who." ;;
        local-ca)
            say "Each device needs two things before it opens the address: the name must"
            say "lead to this computer (the router's DNS, or mDNS for a .local name), and"
            say "the device must trust $dir/inventari-root.crt, the certificate"
            say "of Caddy's authority. Both are in $guide_home"
            say "under \"Without Tailscale\". Then sign in as $who."
            gap=$(local_name_gap)
            [ -z "$gap" ] || printf '\n%s\n' "$gap" ;;
    esac
    say ""
    say "Keep a copy of $dir/.env off this machine, in your password manager:"
    say "no backup holds it, and a restored database needs its keys."
    say "Every later command runs in $dir as \`docker compose ...\`."
    if [ -n "${joined_docker_group:-}" ]; then
        say "You are now in the docker group: log out and back in before running them without sudo."
    fi
    where_to_write
}

report_installed() {
    installed=$(env_value INVENTARI_VERSION)
    if https_answers; then
        say "Inventari $installed is installed in $dir and answers at https://$domain."
        say "Nothing was changed."
        local_name_gap
        if [ -n "$version" ] && [ "$version" != "$installed" ] \
            && version_at_least "$version" "$installed"; then
            say "This installer is for $version. To update, run its line ending in"
            say "\"sh -s -- update\" (\"Updating\" in $guide_manual)."
        fi
        return 0
    fi
    say "Inventari $installed is installed in $dir and its proxy runs, but https://$domain"
    say "does not answer from this machine. Nothing was changed."
    say "Caddy's log says why: cd $dir && $docker compose logs caddy"
    return 1
}

need_release() {
    case "$version" in
        ""|*[!0-9A-Za-z.-]*) refuse "This copy of the installer names no release to install." \
            "Use the one each release publishes: $guide_vps" ;;
    esac
}

main() {
    parse_args "$@"
    [ "$(uname -s)" = Linux ] \
        || refuse "This installer runs on Linux only; macOS and Windows are untested." "$guide_manual describes the installation by hand."
    case "$(uname -m)" in
        x86_64|amd64|aarch64|arm64) ;;
        *) refuse "The published images are for amd64 and arm64, and this machine is $(uname -m)." \
            "$guide_manual builds the images from source." ;;
    esac

    dir="${INVENTARI_DIR:-/opt/inventari}"
    repo="${INVENTARI_REPO:-$repo_default}"
    version="${INVENTARI_VERSION:-$published_release}"
    tmp=$(mktemp -d)
    # The braces: a shell without a terminal reports the redirect it could
    # not open before a 2>/dev/null after it applies.
    trap '{ stty echo </dev/tty; } 2>/dev/null || true; rm -rf "$tmp"' EXIT
    trap 'exit 130' INT TERM

    if [ "$mode" = update ]; then
        need_release
        update
        return
    fi

    if [ -f "$dir/.env" ]; then
        domain=$(env_value DOMAIN)
        route=$(route_of "$domain")
        if find_docker && caddy_running; then
            report_installed
            return
        fi
        say "The installation in $dir (https://$domain) stopped before it finished; it continues."
    else
        need_release
        check_ports
        check_directory
        ! command -v docker >/dev/null 2>&1 || check_docker
        asking=1
        if [ "$mode" = vps ]; then
            route=vps
            ask_domain
            ask_cert_email
        elif [ -n "$local_ca" ]; then
            route=local-ca
            ask_local_name
        else
            route=tailscale
        fi
        ask_admin
        [ -n "$cert_email" ] || cert_email="$admin_email"
    fi

    offer_mdns
    need_docker
    need_git
    if [ "$route" = tailscale ] && [ ! -f "$dir/.env" ]; then
        need_tailscale
    fi
    fetch_release
    write_env
    pull_images
    start_without_proxy
    wait_for_backend
    create_admin
    start_proxy
    wait_for_https
    closing
}

main "$@"
