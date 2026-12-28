#!/bin/sh
# Add, upgrade or remove an outside module on an installation from the
# published images (DEPLOYMENT.md, "Community modules").
#
#   sh scripts/module.sh install <address> --rev <version> [--allow-unsigned]
#   sh scripts/module.sh upgrade <address> --rev <version> [--allow-unsigned] [--force]
#   sh scripts/module.sh uninstall <name> [--drop-data] [--force]
#   sh scripts/module.sh rebuild
#
# A module's screens are compiled into the frontend image, so each change builds
# that image on this machine, from the release's frontend files and the
# modules', while the application keeps running. Nothing changes until the
# package has passed `manage.py module`'s checks and the screens have built.
#
# rebuild builds the screens for the release .env names, which an update needs
# (scripts/install.sh runs it). A module whose screens no longer build is left
# out and named.
#
# `memory` says whether this machine has the memory a build needs; the update
# asks before it changes anything.
set -eu

# What the frontend build takes, rounded up (kB).
memory_needed=1048576
health_wait=600

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }

# refuse <why> [what to do ...]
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
usage: sh scripts/module.sh install <address> --rev <version> [--allow-unsigned]
       sh scripts/module.sh upgrade <address> --rev <version> [--allow-unsigned] [--force]
       sh scripts/module.sh uninstall <name> [--drop-data] [--force]
       sh scripts/module.sh rebuild
USAGE
    exit 2
}

parse_args() {
    [ $# -ge 1 ] || usage
    verb="$1"
    shift
    subject=""
    rev=""
    flags=""
    case "$verb" in
        install|upgrade|uninstall)
            [ $# -ge 1 ] || usage
            subject="$1"
            shift
            case "$subject" in -*) usage ;; esac ;;
        rebuild|memory) ;;
        *) usage ;;
    esac
    while [ $# -gt 0 ]; do
        case "$verb:$1" in
            install:--rev|upgrade:--rev)
                [ $# -ge 2 ] || usage
                rev="$2"
                shift ;;
            install:--allow-unsigned|upgrade:--allow-unsigned) flags="$flags $1" ;;
            upgrade:--force|uninstall:--force|uninstall:--drop-data) flags="$flags $1" ;;
            *) usage ;;
        esac
        shift
    done
    case "$verb" in
        install|upgrade)
            [ -n "$rev" ] || refuse "Name the version to $verb: --rev <version>." \
                "The module's own instructions say which; a tag or a commit of its repository." ;;
    esac
}

# ── The installation ───────────────────────────────────────────────────────

env_value() { sed -n "s/^$1=//p" "$dir/.env" | tail -n 1; }

overlaid() {
    case ":$(env_value COMPOSE_FILE):" in
        *:docker-compose.modules.yml:*) return 0 ;;
        *) return 1 ;;
    esac
}

find_docker() {
    command -v docker >/dev/null 2>&1 || refuse "Docker is not installed here."
    if docker info >/dev/null 2>&1; then
        docker="docker"
    elif command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; then
        docker="sudo docker"
    else
        refuse "Docker does not answer." "Start it with: sudo systemctl enable --now docker"
    fi
}

setup() {
    [ -f "$dir/.env" ] || refuse "$dir holds no installation: it has no .env."
    case "$(env_value COMPOSE_FILE)" in
        *docker-compose.images.yml*) ;;
        *) refuse "This installation builds from source, which this script is not for." \
            "Use manage.py module there (DEPLOYMENT.md, \"Community modules\")." ;;
    esac
    release=$(env_value INVENTARI_VERSION)
    checkout=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$dir/backend/pyproject.toml" | head -n 1)
    [ "$checkout" = "$release" ] \
        || refuse "The files in $dir are release $checkout and .env names $release." \
            "Finish the update first (DEPLOYMENT.md, \"Updating\")."
    git -C "$dir" rev-parse -q --verify HEAD >/dev/null \
        || refuse "git cannot read $dir (its message is above)." \
            "Run this as the account that installed Inventari."
    # The installation's files, with the modules' one whether .env names it yet
    # or not.
    files=""
    old_ifs=$IFS
    IFS=:
    for file in $(env_value COMPOSE_FILE); do
        [ "$file" = docker-compose.modules.yml ] || files="$files -f $file"
    done
    IFS=$old_ifs
    files="$files -f docker-compose.modules.yml"
    # A question the command asks needs a terminal to be answered on.
    tty=""
    [ -t 0 ] || tty="-T"
}

# With the modules' file, for a change being made.
dc() { (cd "$dir" && $docker compose $files "$@"); }

# As .env has it, for the installation as it runs.
installed_dc() { (cd "$dir" && $docker compose "$@"); }

# manage.py in a container of its own: the running application is not touched.
manage() {
    dc run --rm --no-deps $tty -e INVENTARI_MODULE_SCRIPT=1 \
        --entrypoint python backend manage.py "$@"
}

need_memory() {
    available=$($docker run --rm --entrypoint cat \
        "ghcr.io/inventarilabs/inventari-backend:$release" /proc/meminfo \
        | sed -n 's/^MemAvailable: *\([0-9]*\) kB$/\1/p')
    [ -n "$available" ] || refuse "The machine's free memory could not be read."
    [ "$available" -ge "$memory_needed" ] \
        || refuse "Building the screens needs about 1 GB of free memory, and this machine has $((available / 1024)) MB free." \
            "Nothing was changed. Free some memory, or use a larger machine, and run the command again."
}

# The names in the two module trees that are not files of the release.
outside_modules() {
    for tree in backend/app/modules frontend/src/modules; do
        for path in "$dir/$tree"/*/; do
            [ -d "$path" ] || continue
            name=$(basename "$path")
            case "$name" in _*) continue ;; esac
            [ -z "$(git -C "$dir" ls-files -- "$tree/$name")" ] || continue
            if [ -n "$(find "$path" -type f ! -name '*.pyc' | head -n 1)" ]; then
                say "$name"
            fi
        done
    done | sort -u
}

# ── The screens ────────────────────────────────────────────────────────────

# A copy of the release's frontend, with every installed module's screens.
prepare_context() { cp -R "$dir/frontend" "$tmp/context"; }

context_screens() { say "$tmp/context/src/modules/$1"; }

# The screens the last rebuild could not build stay out until the next one.
drop_left_out() {
    [ -f "$left_out" ] || return 0
    while read -r skipped; do
        [ "$skipped" = "${1:-}" ] || rm -rf "$(context_screens "$skipped")"
    done <"$left_out"
}

build() {
    $docker build -t "inventari-frontend-modules:$release-next" "$tmp/context"
}

forget_next() {
    $docker rmi "inventari-frontend-modules:$release-next" >/dev/null 2>&1 || true
}

keep_next() {
    $docker tag "inventari-frontend-modules:$release-next" "inventari-frontend-modules:$release" \
        || refuse "The built screens could not be kept (Docker's message is above)."
    forget_next
}

# ── Changing the installation ──────────────────────────────────────────────

# The container's user writes the trees through its group, so the checkout
# stays its owner's and git goes on working.
open_trees() {
    dc run --rm --no-deps -T --user root --entrypoint sh backend -c \
        'chgrp -R appuser /app/app/modules /frontend-modules && chmod -R g+rwX /app/app/modules /frontend-modules' \
        || refuse "The module directories could not be made writable. Nothing was changed."
}

# use_modules_file yes|no
use_modules_file() {
    list=$(env_value COMPOSE_FILE | tr ':' '\n' | grep -vx 'docker-compose.modules.yml' | paste -sd: -)
    [ "$1" = no ] || list="$list:docker-compose.modules.yml"
    sed -i "s|^COMPOSE_FILE=.*|COMPOSE_FILE=$list|" "$dir/.env" \
        || refuse "COMPOSE_FILE could not be written into $dir/.env."
}

# recreate <pull policy>
recreate() {
    step "Restarting the application"
    installed_dc up -d --no-deps --force-recreate --pull "$1" backend frontend \
        || refuse "The services could not be restarted (Docker's message is above)." \
            "This shows their state: cd $dir && $docker compose ps"
    waited=0
    until installed_dc exec -T backend curl -sf http://localhost:8000/health/ready >/dev/null 2>&1; do
        [ "$waited" -lt "$health_wait" ] \
            || refuse "The application does not answer after the restart." \
                "Its log says why: cd $dir && $docker compose logs backend"
        sleep 5
        waited=$((waited + 5))
    done
}

# install | upgrade
change() {
    need_memory
    step "Checking the package"
    mkdir "$tmp/stage"
    check=""
    [ "$verb" = install ] || check="--upgrade"
    dc run --rm --no-deps $tty --user "$(id -u):$(id -g)" -v "$tmp/stage:/stage" \
        -e INVENTARI_MODULE_SCRIPT=1 --entrypoint python backend \
        manage.py module stage "$subject" --rev "$rev" --into /stage $check $flags \
        || refuse "The package was refused (above). Nothing was changed."
    name=$(cat "$tmp/stage/name")
    commit=$(cat "$tmp/stage/commit")

    step "Building the screens (a few minutes; the application keeps running)"
    prepare_context
    drop_left_out "$name"
    rm -rf "$(context_screens "$name")"
    [ ! -d "$tmp/stage/screens/$name" ] \
        || cp -R "$tmp/stage/screens/$name" "$(context_screens "$name")"
    build || refuse "The screens could not be built (above). Nothing was changed."

    step "Adding the module"
    open_trees
    manage module "$verb" "$subject" --rev "$rev" --expect-commit "$commit" $flags \
        || refuse "The module was not changed (above), and the application is as it was."
    if [ "$verb" = install ] && ! manage db upgrade-modules; then
        manage module uninstall "$name" --force
        refuse "The module's database migrations failed (above), so it was removed again."
    fi
    keep_next
    use_modules_file yes
    forget_left_out "$name"
    recreate never
    printf '\nThe module %s is in place.\n' "$name"
    [ "$verb" != install ] || say "Switch it on in the application: Settings, Modules."
}

forget_left_out() {
    [ -f "$left_out" ] || return 0
    sed -i "/^$1\$/d" "$left_out"
    [ -s "$left_out" ] || rm -f "$left_out"
}

remove() {
    manage module uninstall "$subject" --check || refuse "Nothing was changed."
    remaining=$(outside_modules | grep -vx "$subject" || true)
    if [ -n "$remaining" ]; then
        need_memory
        step "Building the screens without $subject (a few minutes)"
        prepare_context
        drop_left_out
        rm -rf "$(context_screens "$subject")"
        build || refuse "The screens could not be built (above). Nothing was changed."
    fi
    open_trees
    manage module uninstall "$subject" $flags \
        || refuse "The module was not removed (above)."
    if outside_modules | grep -qx "$subject"; then
        return 0
    fi
    forget_left_out "$subject"
    if [ -n "$remaining" ]; then
        keep_next
        recreate never
    else
        # Back to the published screens: later updates build nothing here.
        use_modules_file no
        recreate missing
    fi
    printf '\nThe module %s is removed.\n' "$subject"
}

rebuild() {
    need_memory
    step "Checking the outside modules against release $release"
    rejected=$(manage module list --rejected) \
        || refuse "The modules could not be checked (above)."
    if [ -n "$rejected" ]; then
        say "$rejected"
        say "They stay installed and the application starts without them. A newer"
        say "version of a module is added with: sh scripts/module.sh upgrade <address> --rev <version>"
    fi

    step "Building the screens (a few minutes)"
    prepare_context
    left=""
    if ! build; then
        screens=""
        for name in $(outside_modules); do
            [ ! -d "$(context_screens "$name")" ] || screens="$screens $name"
            rm -rf "$(context_screens "$name")"
        done
        build || refuse "The screens of release $release could not be built, even without outside modules (above)."
        # One at a time, to find which one stops the build.
        for name in $screens; do
            cp -R "$dir/frontend/src/modules/$name" "$(context_screens "$name")"
            if ! build; then
                rm -rf "$(context_screens "$name")"
                left="$left $name"
            fi
        done
    fi
    keep_next
    rm -f "$left_out"
    if [ -n "$left" ]; then
        printf '%s\n' $left >"$left_out"
        say ""
        say "The screens of these modules do not build on release $release and are left out:"
        sed 's/^/    /' "$left_out"
        say "Their data is kept. A newer version of a module is added with:"
        say "    sh scripts/module.sh upgrade <address> --rev <version>"
    fi
    say "The screens are built. They start with: docker compose up -d"
}

main() {
    parse_args "$@"
    dir=$(cd "$(dirname "$0")/.." && pwd)
    left_out="$dir/.inventari-left-out"
    [ -f "$dir/.env" ] || refuse "$dir holds no installation: it has no .env."
    # Without an outside module there are no screens to build, and an update or a
    # deploy asks either way.
    case "$verb" in
        memory|rebuild) overlaid || return 0 ;;
    esac
    find_docker
    setup
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"; forget_next' EXIT
    trap 'exit 130' INT TERM
    case "$verb" in
        install|upgrade) change ;;
        uninstall) remove ;;
        rebuild) rebuild ;;
        memory) need_memory ;;
    esac
}

main "$@"
