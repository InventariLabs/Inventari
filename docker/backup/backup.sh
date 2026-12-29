#!/bin/sh
# Rotating backups of the PostgreSQL database and of the uploaded files,
# encrypted when a key is given.
#
# With AGE_RECIPIENT set, the dump is piped through gzip and age before it
# touches the disk, so the backup volume only ever holds ciphertext.
# AGE_RECIPIENT is an age PUBLIC key: this host can create backups but cannot
# read them back. Restoring needs the matching private key and is documented
# in DEPLOYMENT.md ("Database Backups") — including the procedure that was
# actually run.
#
# With AGE_RECIPIENT empty the stack still backs up — a backup nobody asked
# to encrypt beats none, and a key made only to get past a startup check is
# one nobody has kept. The dump is then plain gzip (<db>-<timestamp>.sql.gz,
# readable by root only), and every run says so in the log.
#
# The uploaded files — photographs, attachments — live in a volume of their
# own (UPLOADS_DIR, mounted read-only), and a database restored without them
# points at pictures that are gone. So every run also archives that volume
# into uploads-<timestamp>.tar.gz[.age], under the same key or the same
# root-only mode as the dump. A volume that cannot be read fails the run after
# the dump is written: the database backup stands, and the restart says the
# files are missing.
#
# Files land in <db>-<timestamp>.sql.gz[.age] and
# uploads-<timestamp>.tar.gz[.age] under last/, and are hard-linked to daily/,
# weekly/ and monthly/ (copied when the filesystem refuses hard links, e.g. an
# SMB mount). Retention: BACKUP_KEEP_DAYS daily, _WEEKS weekly, _MONTHS
# monthly. Every archive is a full copy of the files, so the backup volume
# needs room for that many copies of them. One run happens at container start,
# then once a day at BACKUP_HOUR (UTC), and whenever the application orders one.
#
# contents-<timestamp>.txt goes with each pair and says, in plain text even
# beside encrypted files, how much is in it: counts of records and files, never
# a name or a value.
#
# STATUS_DIR is what the application's Backups screen reads: a volume shared
# with the backend, which never sees BACKUP_DIR. This script owns it and is the
# only writer, except in requests/, where the backend leaves a file to order a
# backup. That file is only looked for and removed, never read.
#
# BACKUP_ONCE=true runs a single backup and exits — for a manual run:
#   docker compose -f docker-compose.prod.yml run --rm -e BACKUP_ONCE=true db-backup
set -eu
set -o pipefail

log() { printf '%s [db-backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

: "${POSTGRES_HOST:?required}"
: "${POSTGRES_DB:?required}"
: "${POSTGRES_USER:?required}"
: "${POSTGRES_PASSWORD:?required}"

AGE_RECIPIENT="${AGE_RECIPIENT:-}"
if [ -n "$AGE_RECIPIENT" ]; then
    EXT="sql.gz.age"
    FILES_EXT="tar.gz.age"
else
    EXT="sql.gz"
    FILES_EXT="tar.gz"
fi

BACKUP_DIR="${BACKUP_DIR:-/backups}"
UPLOADS_DIR="${UPLOADS_DIR:-/uploads}"
STATUS_DIR="${STATUS_DIR:-/status}"
# The backend's user (backend/Dockerfile).
APP_UID="${APP_UID:-1000}"
BACKUP_HOUR="${BACKUP_HOUR:-2}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
KEEP_WEEKS="${BACKUP_KEEP_WEEKS:-4}"
KEEP_MONTHS="${BACKUP_KEEP_MONTHS:-6}"

export PGPASSWORD="$POSTGRES_PASSWORD"

link_or_copy() {
    ln -f "$1" "$2" 2>/dev/null || cp -f "$1" "$2"
}

rotate() {
    # Both extensions of both kinds: a stack that gained or lost its key keeps
    # rotating the backups it made the other way. The record of what a backup
    # holds goes with it.
    find "$BACKUP_DIR/daily" -maxdepth 1 -type f \
        \( -name '*.sql.gz' -o -name '*.sql.gz.age' -o -name '*.tar.gz' -o -name '*.tar.gz.age' \
           -o -name 'contents-*.txt' \) \
        -mtime "+$KEEP_DAYS" -delete
    find "$BACKUP_DIR/weekly" -maxdepth 1 -type f \
        \( -name '*.sql.gz' -o -name '*.sql.gz.age' -o -name '*.tar.gz' -o -name '*.tar.gz.age' \
           -o -name 'contents-*.txt' \) \
        -mtime "+$((KEEP_WEEKS * 7 + 1))" -delete
    find "$BACKUP_DIR/monthly" -maxdepth 1 -type f \
        \( -name '*.sql.gz' -o -name '*.sql.gz.age' -o -name '*.tar.gz' -o -name '*.tar.gz.age' \
           -o -name 'contents-*.txt' \) \
        -mtime "+$((KEEP_MONTHS * 31 + 1))" -delete
    # Leftovers of an interrupted run; the name never survives a successful
    # one, so anything this old means the process died mid-dump.
    find "$BACKUP_DIR/last" -maxdepth 1 -type f -name '*.part' -mmin +60 -delete
}

# publish <name> <kind> <ext> <file>: last/<file>.part becomes the newest
# file of its kind (sql.gz, tar.gz or txt) — renamed into place, <name>-latest
# pointed at it, the previous one in last/ (made with or without a key)
# removed, and linked into the daily, weekly and monthly folders.
publish() {
    local name="$1" kind="$2" ext="$3" file="$4"
    # Published only once the whole pipeline succeeded; .part is invisible
    # to the retention of the folders below and to a restore attempt.
    mv -f "$BACKUP_DIR/last/$file.part" "$BACKUP_DIR/last/$file"
    ln -sfn "$file" "$BACKUP_DIR/last/${name}-latest.${ext}"
    # Only the newest of the kind stays in last/ — whichever way it was made.
    find "$BACKUP_DIR/last" -maxdepth 1 -type f \
        \( -name "*.${kind}" -o -name "*.${kind}.age" \) ! -name "$file" -delete
    find "$BACKUP_DIR/last" -maxdepth 1 -type l -name "${name}-latest.*" \
        ! -name "${name}-latest.${ext}" -delete

    link_or_copy "$BACKUP_DIR/last/$file" "$BACKUP_DIR/daily/${name}-${day}.${ext}"
    link_or_copy "$BACKUP_DIR/last/$file" "$BACKUP_DIR/weekly/${name}-${week}.${ext}"
    link_or_copy "$BACKUP_DIR/last/$file" "$BACKUP_DIR/monthly/${name}-${month}.${ext}"
}

# seal <part>: stdin to <part>, through age when there is a key, readable by
# root only when there is not.
seal() {
    if [ -n "$AGE_RECIPIENT" ]; then
        age --encrypt --recipient "$AGE_RECIPIENT" --output "$1"
    else
        # umask: a plain backup is readable by root only, not by every user on the host.
        (umask 077 && cat > "$1")
    fi
}

archive_files() {
    files_base="uploads-${stamp}.${FILES_EXT}"
    part="$BACKUP_DIR/last/$files_base.part"
    if [ ! -d "$UPLOADS_DIR" ]; then
        log "files archive FAILED — ${UPLOADS_DIR} is not there, so the uploaded" \
            "photographs and attachments are NOT in this backup (the database dump stands)"
        return 1
    fi
    log "archiving the uploaded files in ${UPLOADS_DIR} to ${files_base}"
    if ! tar -C "$UPLOADS_DIR" -cf - . | gzip -6 | seal "$part"; then
        rm -f "$part"
        log "files archive FAILED — the uploaded photographs and attachments are" \
            "NOT in this backup (the database dump stands)"
        return 1
    fi
    publish uploads tar.gz "$FILES_EXT" "$files_base"
}

# What the backup being made holds, one key=value a line. A count that cannot be
# taken is left out: it must not cost the backup.
record_contents() {
    contents="contents-${stamp}.txt"
    {
        echo "taken_at=$(date -u +%s)"
        psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c "
            SELECT 'people=' || count(*) FROM users WHERE NOT is_assistant
            UNION ALL SELECT 'products=' || count(*) FROM product_templates
            UNION ALL SELECT 'stock_records=' || count(*) FROM items WHERE NOT is_deleted" \
            || log "the records could not be counted (the backup is not affected)" >&2
        [ "$files_ok" != true ] || echo "files=$(find "$UPLOADS_DIR" -type f | wc -l)"
    } > "$BACKUP_DIR/last/$contents.part"
    publish contents txt txt "$contents"
}

# put <name>: stdin becomes a file of the status volume, whole or not at all.
put() {
    cat > "$STATUS_DIR/$1.new"
    chmod 644 "$STATUS_DIR/$1.new"
    mv -f "$STATUS_DIR/$1.new" "$STATUS_DIR/$1"
}

# Every kept file and what each run holds, as the application lists them. last/
# is left out: its files are the newest of the other folders.
report() {
    {
        if [ -n "$AGE_RECIPIENT" ]; then echo "encrypted"; fi
        if [ -s "$BACKUP_DIR/last-verified" ]; then
            printf 'verified\t%s\n' "$(cut -f1 "$BACKUP_DIR/last-verified")"
        fi
        for folder in daily weekly monthly; do
            [ -d "$BACKUP_DIR/$folder" ] || continue
            find "$BACKUP_DIR/$folder" -maxdepth 1 -type f ! -name '*.txt' \
                -exec stat -c "file	$folder	%s	%Y	%n" {} +
            for record in "$BACKUP_DIR/$folder"/contents-*.txt; do
                [ -f "$record" ] || continue
                printf 'contents\t%s\t%s\t%s\n' "$folder" "${record##*/}" \
                    "$(tr '\n' ' ' < "$record")"
            done
        done
    } | put catalogue
}

prepare_status() {
    mkdir -p "$STATUS_DIR/requests"
    chown "$APP_UID" "$STATUS_DIR/requests" 2>/dev/null \
        || log "the application cannot order backups: ${STATUS_DIR}/requests could not be handed to it"
    chmod 700 "$STATUS_DIR/requests"
}

# The way out of a run that did not finish, whatever stopped it. The failure
# stays on record until a backup succeeds: the restart that follows begins a new
# run at once, and the reason would be gone before anybody read it. The time is
# that of the first failure since the last success.
on_exit() {
    [ "$1" != 0 ] && [ -n "$making" ] || return 0
    since="$(cut -f2 "$STATUS_DIR/failed" 2>/dev/null || true)"
    printf '%s\t%s\n' "$making" "${since:-$(date -u +%s)}" | put failed
    report || true
    rm -f "$STATUS_DIR/running"
}
making=""
trap 'on_exit $?' EXIT
trap 'exit 130' INT TERM

# One run at a time, whichever container started it: a run deletes the older
# files of last/, a neighbour's fresh ones included.
backup() {
    exec 9>"$STATUS_DIR/lock"
    # Whoever can open it can hold it, so the application must not.
    chmod 600 "$STATUS_DIR/lock"
    flock 9
    making=database
    date -u +%s | put running
    # After the line above, so an order is never neither waiting nor running;
    # -r because the name is the application's to create.
    rm -rf "$STATUS_DIR/requests/now"
    run_backup
    making=""
    report
    rm -f "$STATUS_DIR/failed" "$STATUS_DIR/running"
    flock -u 9
}

run_backup() {
    mkdir -p "$BACKUP_DIR/last" "$BACKUP_DIR/daily" \
             "$BACKUP_DIR/weekly" "$BACKUP_DIR/monthly"

    stamp="$(date -u +%Y%m%d-%H%M%S)"
    day="$(date -u +%Y%m%d)"
    week="$(date -u +%G%V)"
    month="$(date -u +%Y%m)"
    base="${POSTGRES_DB}-${stamp}.${EXT}"
    part="$BACKUP_DIR/last/$base.part"

    if [ -n "$AGE_RECIPIENT" ]; then
        log "dumping ${POSTGRES_DB} from ${POSTGRES_HOST} and encrypting to ${base}"
    else
        log "WARNING: AGE_RECIPIENT is empty, so this backup is stored UNENCRYPTED" \
            "in ${BACKUP_DIR} — whoever can read that disk can read the database." \
            "To encrypt: run 'make backup-key', put its AGE_RECIPIENT line in .env" \
            "and recreate db-backup (DEPLOYMENT.md, \"Database Backups\")."
        log "dumping ${POSTGRES_DB} from ${POSTGRES_HOST} to ${base}"
    fi
    if ! pg_dump -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
        | gzip -9 | seal "$part"; then
        rm -f "$part"
        log "dump FAILED — no new backup was written"
        return 1
    fi
    publish "$POSTGRES_DB" sql.gz "$EXT" "$base"

    making=files
    files_ok=true
    archive_files || files_ok=false
    record_contents
    rotate

    log "backup written: $base ($(wc -c < "$BACKUP_DIR/last/$base") bytes)"
    if [ "$files_ok" = true ]; then
        log "files written: $files_base ($(wc -c < "$BACKUP_DIR/last/$files_base") bytes)"
    else
        return 1
    fi
}

prepare_status

if [ "${BACKUP_ONCE:-false}" = "true" ]; then
    backup
    exit 0
fi

# A sign of life for the application, during a long dump too.
while :; do
    touch "$STATUS_DIR/alive"
    sleep 30
done &
# The backups there are, shown while the first run is still being made.
report

# A run at every start means a fresh container has a restore point straight
# away, and a failure exits so the restart policy makes it loud instead of
# waiting silently for the next night.
backup
while :; do
    now="$(date -u +%s)"
    target_at=$((BACKUP_HOUR * 3600))
    since_midnight=$((now % 86400))
    if [ "$since_midnight" -lt "$target_at" ]; then
        wait=$((target_at - since_midnight))
    else
        wait=$((86400 - since_midnight + target_at))
    fi
    log "next backup in ${wait}s"
    due=$((now + wait))
    while [ "$(date -u +%s)" -lt "$due" ] && [ ! -e "$STATUS_DIR/requests/now" ]; do
        # verify.sh has proven a restore since the list was written.
        [ ! "$BACKUP_DIR/last-verified" -nt "$STATUS_DIR/catalogue" ] || report
        sleep 5
    done
    [ ! -e "$STATUS_DIR/requests/now" ] || log "a backup was ordered from the application"
    backup
done
