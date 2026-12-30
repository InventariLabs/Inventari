import os
from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.logging import get_logger
from app.core.operator_error import OperatorError

# The upstream repository — the source link of an unmodified installation.
UPSTREAM_SOURCE_CODE_URL = 'https://github.com/InventariLabs/Inventari'

_logger = get_logger(__name__)


def _uploads_path_for_this_host(path: str) -> str:
    """The container's uploads path, moved beside the backend on a host.

    On a host with no ``/app`` (a backend started with ``uv run uvicorn``) the default
    ``/app/uploads`` is unwritable and the import of ``app.main`` dies, so
    ``backend/uploads``, which git ignores, takes its place. Any other path is the
    operator's and is left alone.
    """
    if path == '/app/uploads' and not Path('/app').is_dir():
        return str(Path(__file__).resolve().parent.parent / 'uploads')
    return path


class Settings(BaseSettings):
    # Database
    DATABASE_URL: str = 'postgresql://localhost/inventari'
    PRODUCTS_DATABASE_URL: str | None = None
    # For migrations (entrypoint.sh, through migration_database_url) and the db CLI
    # commands. Points straight at Postgres: the migration advisory lock is
    # session-scoped, and a transaction-mode pooler would hand the lock and the unlock
    # to different server connections. Falls back to DATABASE_URL.
    MIGRATION_DATABASE_URL: str | None = None
    # Transaction retry for serialization conflicts and deadlocks (SQLSTATE
    # 40001/40P01), see app/core/db_retry.py: total attempts per request (1 = no retry),
    # backoff and jitter in milliseconds, and the body size in bytes above which a
    # request is not buffered and so not retried.
    DB_RETRY_MAX_ATTEMPTS: int = 3
    DB_RETRY_BACKOFF_MS: int = 10
    DB_RETRY_JITTER_MS: int = 20
    DB_RETRY_MAX_BODY_BYTES: int = 262144

    # Redis
    REDIS_URL: str = 'redis://localhost:6379'
    # Optional dedicated instance with a noeviction policy for eviction-critical keys
    # (token blacklist, rate limiter). Falls back to REDIS_URL.
    REDIS_CRITICAL_URL: str | None = None
    REDIS_STREAM_NAME: str = 'inventari_stream'
    REDIS_TASKS_STREAM_NAME: str = 'inventari_tasks'
    # XADD MAXLEN (approximate) caps the streams' growth; the reaper reclaims pending
    # entries idle longer than CLAIM_IDLE_MS (XAUTOCLAIM).
    EVENT_STREAM_MAXLEN: int = 100000
    TASK_STREAM_MAXLEN: int = 10000
    STREAM_CLAIM_IDLE_MS: int = 60000

    # How many days finished rows stay in the tables that would otherwise only grow
    # (app/services/table_retention.py, docs/SCALING.md). Mail outlives the 97 days an
    # invitation can be listed with how its mail ended.
    EVENT_OUTBOX_RETENTION_DAYS: int = Field(7, ge=1)
    EMAIL_JOB_RETENTION_DAYS: int = Field(120, ge=1)
    NOTIFICATION_READ_RETENTION_DAYS: int = Field(90, ge=1)
    NOTIFICATION_UNREAD_RETENTION_DAYS: int = Field(365, ge=1)

    # JWT
    SECRET_KEY: str = ''
    ALGORITHM: str = 'HS256'
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # Per-deployment salt for Fernet key derivation, REQUIRED in production (>=16
    # bytes). If unset, dev/test generates a random one, so secrets do not survive a
    # restart. See crypto_service._get_fernet.
    FERNET_SALT: str = ''
    # The key organization secrets are encrypted with. Empty means SECRET_KEY, which
    # ties both jobs to one key; crypto_service._get_fernet says why they are worth
    # separating.
    ENCRYPTION_KEY: str = ''
    # The key a rotation moves away from: still read, never written, until `manage.py
    # secrets reencrypt --apply` has rewritten every stored secret under the current
    # one. Empty outside a rotation.
    PREVIOUS_ENCRYPTION_KEY: str = ''
    # Read only so the startup check below can refuse the example placeholder; the
    # backend itself connects through DATABASE_URL.
    DB_PASSWORD: str = ''
    PRODUCTS_DB_PASSWORD: str = ''

    # The model an organization gets when it has bound none (the env fallback in
    # core/llm/registry.py). LLM_PROVIDER is any provider the AI Connections screen
    # offers that speaks an LLM protocol. OPENROUTER_API_KEY is the former name of
    # LLM_API_KEY, still read when that one is empty (see _llm_key_has_one_name).
    # LLM_CAPABILITIES says what the model can do, comma-separated: text, vision. Empty
    # is text,vision for openrouter and text alone for any other provider. Checked at
    # start-up below.
    LLM_API_KEY: str | None = None
    OPENROUTER_API_KEY: str | None = None
    LLM_PROVIDER: str = 'openrouter'
    LLM_API_BASE_URL: str = 'https://openrouter.ai/api/v1'
    LLM_MODEL: str | None = None
    LLM_CAPABILITIES: str = ''

    # Uploads
    # Hard ceiling enforced before the body is buffered, for a backend running without
    # the reverse proxy, which caps bodies in the Caddyfile. Per-endpoint limits
    # (attachments 10MB, equipment 20MB, imports 50MB, vision images 10MB) apply on top.
    MAX_REQUEST_BODY_SIZE: int = 53477376  # 51MB: 50MB payload + multipart overhead

    # File Storage Backend
    FILE_STORAGE_BACKEND: str = 'local'
    FILE_STORAGE_LOCAL_PATH: str = Field('/app/uploads', validate_default=True)
    FILE_STORAGE_S3_BUCKET: str | None = None
    FILE_STORAGE_S3_ACCESS_KEY: str | None = None
    FILE_STORAGE_S3_SECRET_KEY: str | None = None
    FILE_STORAGE_S3_REGION: str = 'us-east-1'
    FILE_STORAGE_S3_ENDPOINT_URL: str | None = None

    # Where the backup service of the production stack reports, and takes orders
    # for a backup. Unset: this installation has no such service.
    BACKUP_STATUS_DIR: str | None = None

    # CORS
    FRONTEND_URL: str = 'http://localhost:5173'

    # Emails (SMTP) - optional, can be set via UI
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    # 'none' | 'starttls' | 'ssl'. Unset, the port decides: 587 is STARTTLS, 465 is SSL,
    # anything else plaintext.
    SMTP_ENCRYPTION: str | None = None
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    EMAILS_FROM_EMAIL: str = 'noreply@inventari.app'
    EMAILS_FROM_NAME: str = 'Inventari'
    # The public URL of the demo's email inbox, which the sign-in screen points visitors
    # at: the demo sends no real mail, Mailpit beside it catches everything. Empty on a
    # normal install.
    DEMO_INBOX_URL: str = ''
    # Whether this instance is the public demo. Declared, never inferred from, say, a
    # database name. On a demo the organization's own SMTP settings cannot be saved and
    # are never used: every message goes through the system SMTP, which
    # `docker-compose.demo.yml` pins to the Mailpit beside the stack. Read it from here,
    # not `os.getenv`, so the backend and the mail-sending processes agree.
    INVENTARI_DEMO: bool = False
    # What a demo lets visitors upload between two resets, in megabytes: one file, and
    # everything the instance holds in file storage. Read only when INVENTARI_DEMO is
    # on.
    DEMO_UPLOAD_FILE_MB: float = 2
    DEMO_UPLOAD_TOTAL_MB: float = 200
    # On a demo every visitor gets an organization of their own, from a pool the
    # demo-reset service keeps seeded (docs/DEMO.md): how many wait seeded, how many are
    # handed out between two nightly resets, and how often one address may ask for one.
    DEMO_SANDBOX_POOL_SIZE: int = 3
    DEMO_SANDBOX_DAILY_CAP: int = 100
    DEMO_SANDBOX_RATE_LIMIT: str = '10/hour'
    # AI requests each demo organization may make between two resets (the count is
    # monthly, the organizations live a night). The demo serves AI from the
    # environment's key, which nothing on screen can bound; the other half is the
    # spending cap at the provider (docs/DEMO.md).
    DEMO_AI_REQUESTS_MONTHLY: int = 20

    # Who runs this installation and how to reach them (an email address or a URL), as
    # the public privacy page states it. Never put a name in the code: every self-hosted
    # copy would claim to be somebody else's. Empty means unset, and the page says so.
    OPERATOR_NAME: str = ''
    OPERATOR_CONTACT: str = ''

    # How many days this installation keeps its server logs, as the public privacy page
    # states it (GDPR art. 13). It enforces nothing: the operator sets it to match the
    # host's journald retention (DEPLOYMENT.md, "Keeping the server's logs"). The demo
    # sets 7, to match its nightly pruner.
    LOG_RETENTION_DAYS: int = 30

    # App
    DEBUG: bool = False
    TESTING: bool = False
    SQL_ECHO: bool = False
    # Lets a browser cookie turn any API call into a failure, to reach a screen's error
    # state on purpose. Registered only when DEBUG is also on; see app/main.py and
    # core/qa_fault_injection.py.
    QA_FAULT_INJECTION: bool = False
    # Disables the global rate limiter (core/limiter.py) so a load test measures the
    # app. Refused outside DEBUG/TESTING unless the operator also sets
    # LOAD_TESTING_ACK_UNSAFE; see the validation below.
    LOAD_TESTING: bool = False
    LOAD_TESTING_ACK_UNSAFE: bool = False
    # See check_testing_mode_is_deliberate: TESTING with DEBUG off is refused
    # unless the operator says the combination is meant.
    TESTING_ACK_UNSAFE: bool = False
    # Under TESTING the backend still gives the token blacklist its Redis, so a browser
    # spec sees a spent reset link or a signed-out session refused. The backend test
    # suite turns it off (conftest.py): it enters the lifespan hundreds of times and
    # installs its own fake store where a test needs one.
    TESTING_TOKEN_REVOCATION: bool = True
    STRICT_STARTUP: bool = False
    # A module whose manifest says ``not_released`` is hidden and cannot be switched on
    # unless this is true (MODULES_GUIDE.md, "A module that is not released yet"). Off
    # in production; the development compose file and the test runs turn it on.
    ALLOW_UNRELEASED_MODULES: bool = False

    # Logging
    LOG_LEVEL: str = 'INFO'
    LOG_DIR: str = '/app/logs'

    # Global backstop per request bucket, in slowapi limits syntax; `app.core.limiter`
    # derives the bucket (API key > JWT user > client IP). Endpoints needing another
    # value carry their own `@limiter.limit`.
    RATE_LIMIT_PER_IP: str = '200 per minute'

    # Login brute-force guard. The local dev stack overrides it in docker-compose.yml,
    # because E2E suites log in per spec file.
    RATE_LIMIT_LOGIN: str = '5 per minute'

    # Token refresh guard. Every SPA boot calls /auth/refresh and the bucket falls back
    # to the client IP, so the dev stack overrides this one too.
    RATE_LIMIT_REFRESH: str = '20 per minute'

    # Webhooks
    WEBHOOKS_ALLOW_PRIVATE_NETWORKS: bool = False

    # LLM outbound requests: a self-hosted Ollama/LM Studio on a private address needs
    # this on; SaaS deployments leave it off.
    LLM_ALLOW_PRIVATE_NETWORKS: bool = False

    # A mail server an organization names in its settings must have a public address
    # unless this is on. SMTP_HOST, the installation's own, is never judged.
    SMTP_ALLOW_PRIVATE_NETWORKS: bool = False

    # How long one model call may take. Two defaults, because a cloud endpoint silent
    # for a minute is not going to answer, while a small vision model on a consumer
    # graphics card can take over a minute for one photograph. The connection's provider
    # decides which applies (app.core.llm.timeouts).
    LLM_REQUEST_TIMEOUT_SECONDS: float = 60.0
    LLM_LOCAL_REQUEST_TIMEOUT_SECONDS: float = 300.0

    # Cloud/SaaS settings
    SUPERUSER_EMAIL: str | None = None

    # Where this instance's source code can be had, shown on the About screen. AGPL-3.0
    # §13 obliges whoever serves a modified version over a network to offer its source,
    # so a fork points this at its own repository.
    SOURCE_CODE_URL: str = UPSTREAM_SOURCE_CODE_URL

    # Ed25519 public keys the installer trusts beside the Inventari keys the release
    # ships (app/core/shipped_module_keys.py). Entries separated by commas or newlines, each ``key_id=<base64 public
    # key>``; an entry without an id, or naming a shipped key, is skipped with a
    # warning. Empty means only modules certified by Inventari verify.
    MODULE_SIGNING_PUBLIC_KEYS: str = ''

    model_config = SettingsConfigDict(
        env_file=('.env', '../.env'),
        env_file_encoding='utf-8',
        case_sensitive=False,
        # The root .env is Compose's file too and holds keys no field names (DB_USER,
        # printer keys); pydantic would reject them and a host run would not start.
        extra='ignore',
    )

    @model_validator(mode='after')
    def _llm_key_has_one_name(self) -> 'Settings':
        # Everything reads LLM_API_KEY; the old name only fills it in. The warning
        # prints once per process, so one start shows it several times, as with the
        # other settings warnings: a once-per-host guard would need shared state.
        old = self.OPENROUTER_API_KEY
        if old and not self.LLM_API_KEY:
            self.LLM_API_KEY = old
        elif old and old != self.LLM_API_KEY:
            _logger.warning(
                'Both LLM_API_KEY and OPENROUTER_API_KEY are set and differ: '
                'using LLM_API_KEY. Remove OPENROUTER_API_KEY, the name this '
                'setting had before.'
            )
        return self

    @field_validator('FILE_STORAGE_LOCAL_PATH')
    @classmethod
    def _uploads_path_exists_on_this_host(cls, value: str) -> str:
        return _uploads_path_for_this_host(value)

    @property
    def migration_database_url(self) -> str:
        """URL migrations and the advisory lock use — direct, never pooled."""
        return self.MIGRATION_DATABASE_URL or self.DATABASE_URL


settings = Settings()

# Post-initialization validation
if not settings.DEBUG and 'user:password' in settings.DATABASE_URL:
    raise OperatorError(
        'DATABASE_URL contains default credentials. Set a proper DATABASE_URL for production.'
    )

_WEAK_SECRET_KEYS = frozenset(
    {
        'your-super-secret-key-change-in-production',
        'changeme',
        'secret',
        'insecure',
        'super-secret',
        'my-secret-key',
    }
)

if not settings.SECRET_KEY:
    if settings.DEBUG:
        import secrets

        settings.SECRET_KEY = secrets.token_urlsafe(32)
        _logger.warning(
            'SECRET_KEY not set. Generated a random key for this session. Set SECRET_KEY env variable for production.'
        )
    else:
        raise OperatorError(
            'SECRET_KEY must be set in environment variables for production!'
        )
elif settings.SECRET_KEY in _WEAK_SECRET_KEYS:
    import os

    _is_dev = (
        settings.DEBUG or settings.TESTING or os.getenv('TESTING', '').lower() == 'true'
    )
    if not _is_dev:
        raise OperatorError(
            'SECRET_KEY is a known weak value. '
            'Generate a proper one: python -c "import secrets; print(secrets.token_urlsafe(32))"'
        )
    _logger.warning(
        'SECRET_KEY is a known weak value. This is acceptable in '
        'DEBUG/TESTING mode but must be changed for production.'
    )

# Minimum key length for HS256 (NIST SP 800-107: >= 256-bit / 32 bytes). The blocklist
# above rejects only known-weak literals, not a short key such as 'a'.
_key_bytes = len(settings.SECRET_KEY.encode('utf-8'))
if _key_bytes < 32:
    _is_dev = (
        settings.DEBUG or settings.TESTING or os.getenv('TESTING', '').lower() == 'true'
    )
    _msg = (
        f'SECRET_KEY must be at least 32 bytes for HS256 security (current: {_key_bytes} bytes). '
        'Generate with: python -c "import secrets; print(secrets.token_urlsafe(32))"'
    )
    if not _is_dev:
        raise OperatorError(_msg)
    _logger.warning(_msg)


def check_testing_mode_is_deliberate(
    *, debug: bool, testing: bool, ack_unsafe: bool
) -> None:
    """Refuse ``TESTING=true`` on a deployment that is otherwise production.

    TESTING is not a quieter DEBUG. It returns a valid password-reset token
    (``_dev_token``) to anyone who names an address that exists, makes the token
    blacklist fail open, so a Redis outage stops revoking anything, and accepts a
    SECRET_KEY from the known-weak list. With ``DEBUG=false`` nothing else shows that
    these are off.

    ``ack_unsafe`` lets it through for an E2E stack that wants production-like settings
    with the test hooks on.
    """
    if not testing or debug or ack_unsafe:
        return
    raise OperatorError(
        'TESTING=true with DEBUG=false. TESTING enables the password-reset '
        'dev-token response, makes the token blacklist fail open and accepts a '
        'known-weak SECRET_KEY — none of which belong on a deployment that '
        'looks like production from every other angle. Refusing to start: set '
        'TESTING=false for a normal deployment, or TESTING_ACK_UNSAFE=true if '
        'this really is a test stack.'
    )


check_testing_mode_is_deliberate(
    debug=settings.DEBUG,
    testing=settings.TESTING or os.getenv('TESTING', '').lower() == 'true',
    ack_unsafe=settings.TESTING_ACK_UNSAFE,
)

_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
_LLM_ENV_CAPABILITIES = ('text', 'vision')


def llm_env_capabilities(provider: str, capabilities: str) -> frozenset[str]:
    """What the environment's model is declared to do (``LLM_CAPABILITIES``).

    The resolver refuses a purpose against this before any call is made, so a text-only
    model is not handed photographs.
    """
    declared = frozenset(c.strip() for c in capabilities.split(',') if c.strip())
    if not declared:
        return frozenset(
            _LLM_ENV_CAPABILITIES if provider == 'openrouter' else ('text',)
        )
    unknown = declared.difference(_LLM_ENV_CAPABILITIES)
    if unknown:
        raise OperatorError(
            f'LLM_CAPABILITIES names {", ".join(sorted(unknown))}, which no '
            f'model is asked for. Allowed: {", ".join(_LLM_ENV_CAPABILITIES)}.'
        )
    return declared


def check_llm_environment(
    *, provider: str, api_key: str | None, base_url: str, capabilities: str
) -> None:
    """Refuse an environment model the fallback could not call as written.

    The env fallback reaches organizations nobody configured (a fresh install, a demo
    rebuilt every night), so a mistake here would show as AI missing everywhere, with
    nothing naming the variable.
    """
    from app.core.llm.enums import LlmProvider, protocol_for

    allowed = sorted(p.value for p in LlmProvider if protocol_for(p.value))
    if provider not in allowed:
        raise OperatorError(
            f'LLM_PROVIDER={provider!r} is not a provider this server can call '
            f'a model through. Allowed: {", ".join(allowed)}.'
        )
    llm_env_capabilities(provider, capabilities)
    if not api_key:
        return
    base = base_url.strip().rstrip('/')
    if not base:
        raise OperatorError(
            'LLM_API_KEY is set but LLM_API_BASE_URL is empty: set it '
            f'to the endpoint of the {provider} API.'
        )
    if provider != 'openrouter' and base == _OPENROUTER_BASE_URL:
        raise OperatorError(
            f'LLM_PROVIDER={provider} but LLM_API_BASE_URL is still the '
            'OpenRouter address, so the key would be sent to OpenRouter. Set '
            f'LLM_API_BASE_URL to the {provider} endpoint (.env.example has '
            'examples).'
        )


check_llm_environment(
    provider=settings.LLM_PROVIDER,
    api_key=settings.LLM_API_KEY,
    base_url=settings.LLM_API_BASE_URL,
    capabilities=settings.LLM_CAPABILITIES,
)

# Production startup validation
_is_prod = not settings.DEBUG and not settings.TESTING

# LOAD_TESTING switches the global rate limiter off (core/limiter.py). In a real
# deployment that removes brute-force protection from every endpoint without a log line,
# so refuse to start. The load-test stack (docker-compose.loadtest-backend.yml) opts in
# explicitly.
if settings.LOAD_TESTING and _is_prod and not settings.LOAD_TESTING_ACK_UNSAFE:
    raise OperatorError(
        'LOAD_TESTING=true disables the global rate limiter, and DEBUG/TESTING are off. '
        'Refusing to start: this would run production traffic with no brute-force protection. '
        'Set LOAD_TESTING=false for a normal deployment, or — if this really is a load-test '
        'run — set LOAD_TESTING_ACK_UNSAFE=true to acknowledge the limiter stays off.'
    )


def frontend_url_is_deployable(url: str) -> bool:
    """False for a FRONTEND_URL that only makes sense on a developer's machine.

    Every invitation, registration and password-reset mail is built from this value.
    Left at its default in production it does not fail: it sends links to localhost.
    """
    if not url:
        return False
    host = urlparse(url).hostname or ''
    return host.lower() not in {'localhost', '127.0.0.1', '::1', '0.0.0.0'}


def warn_if_frontend_url_is_local() -> bool:
    """Log a warning when a production server builds its links to localhost.

    Called from the server's startup, not on import: every ``manage.py`` command and
    lint run imports the settings. Returns whether it warned, so a test can assert on
    the decision.
    """
    if settings.DEBUG or settings.TESTING:
        return False
    if frontend_url_is_deployable(settings.FRONTEND_URL):
        return False
    _logger.warning(
        'FRONTEND_URL is %s — every invitation, registration and '
        'password-reset link is built from it, so on a real deployment '
        'those mails go out pointing at a machine the recipient does not '
        'have. Set FRONTEND_URL to the address people actually use.',
        settings.FRONTEND_URL or '(empty)',
    )
    return True


if _is_prod:
    _required = {
        'DATABASE_URL': settings.DATABASE_URL,
        'REDIS_URL': settings.REDIS_URL,
        'SECRET_KEY': settings.SECRET_KEY,
    }
    _missing = [
        k
        for k, v in _required.items()
        if not v or v.startswith('postgresql://localhost')
    ]
    if _missing:
        raise OperatorError(
            f'Missing or default production values for: {", ".join(_missing)}. '
            'Set them in environment variables before starting in production mode.'
        )

#: The marker every placeholder in the shipped example files carries (.env.example,
#: backend/.env.example). Matched anywhere in a value, so a placeholder password inside
#: a copied DATABASE_URL is caught too.
_PLACEHOLDER_MARKERS = ('change-me', 'change_me')


def placeholder_settings(values: dict[str, object]) -> list[str]:
    """Names of the settings whose value is still an example placeholder."""
    return sorted(
        name
        for name, value in values.items()
        if isinstance(value, str)
        and any(marker in value.lower() for marker in _PLACEHOLDER_MARKERS)
    )


_placeholders = placeholder_settings(settings.model_dump())
if _is_prod and _placeholders:
    raise OperatorError(
        f'{", ".join(_placeholders)} still carry the placeholder from the '
        'example configuration file. Replace each with a value of your own '
        '(secrets: openssl rand -hex 32) before starting with DEBUG off.'
    )

# FERNET_SALT must be a per-deployment random value (>=16 bytes) in production; dev/test
# generates one. The dev value below clears the length check, so a copied .env would
# pass without being per-deployment: hence the blocklist.
_WEAK_FERNET_SALTS = frozenset(
    {
        'dev-fernet-salt-please-rotate-1234567890abcdef',
        'change-me-generate-with-openssl-rand-hex-32',
        'inventari-fernet-salt',
        'changeme',
    }
)

_fernet_salt_bytes = len(settings.FERNET_SALT.encode('utf-8'))
if _is_prod and _fernet_salt_bytes < 16:
    raise OperatorError(
        'FERNET_SALT must be set to a per-deployment random value (>=16 bytes) '
        'in production. Generate with: '
        'python -c "import secrets; print(secrets.token_urlsafe(32))"'
    )
if _is_prod and settings.FERNET_SALT in _WEAK_FERNET_SALTS:
    raise OperatorError(
        'FERNET_SALT is a known example value shipped with the project. '
        'Generate a per-deployment one: '
        'python -c "import secrets; print(secrets.token_urlsafe(32))"'
    )
if not settings.FERNET_SALT and not _is_prod:
    import secrets

    settings.FERNET_SALT = secrets.token_urlsafe(32)
    _logger.warning(
        'FERNET_SALT not set. Generated a random salt for this session. '
        'Set FERNET_SALT env variable for production.'
    )
