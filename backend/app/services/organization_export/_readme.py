"""The README of an organization's copy, in the reader's language."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

from app.i18n._types import Language


@dataclass(frozen=True)
class TableFile:
    """One table's records as written."""

    table: str
    rows: int
    omitted: tuple[str, ...]
    references: tuple[tuple[str, str], ...]


@dataclass
class Contents:
    """What went into an archive, and what did not."""

    organization_id: str
    tables: list[TableFile] = field(default_factory=list)
    #: table -> reason key (:data:`._scope.LEFT_OUT`).
    left_out: dict[str, str] = field(default_factory=dict)
    files: int = 0
    missing_files: list[str] = field(default_factory=list)


_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'title': 'A copy of your data',
        'intro': (
            'Everything your organization has in Inventari: its records and its '
            'uploaded files. Nothing here can be read back into Inventari; to '
            'restore an installation, use the server backup.'
        ),
        'format_title': 'The format',
        'format': (
            'Each file in `data/` holds the records of one table, as JSON Lines: '
            'UTF-8 text with one JSON object per line, one line per record, keys '
            'named after the columns. Times are ISO 8601, amounts are exact '
            'decimal numbers, and records point at each other by `id`. A table '
            'with no records has no file.'
        ),
        'records_title': 'Records',
        'refers_to': 'refers to',
        'omitted': 'left out',
        'files_title': 'Uploaded files',
        'files': (
            '{count} files in `files/`: photos, attachments, the logo and other '
            'uploads. A record that names `{organization_id}/items/photo.webp` '
            'means `files/items/photo.webp`.'
        ),
        'missing': 'These files could not be found on the server:',
        'left_title': 'What is not here',
        'secrets': (
            'Passwords, login and access tokens, API keys, invitation codes and '
            'other stored secrets are never included. The columns holding them '
            'are listed as left out above, and a secret kept inside settings or '
            'history reads `null`.'
        ),
        'tables_left': 'These tables are left out as a whole:',
        'installation': 'belongs to the server installation, not to one organization',
        'schema': 'the version of the database structure',
        'mail_queue': 'e-mails waiting to be sent, which carry sign-in links',
        'event_queue': 'the queue that delivers notices to other systems',
        'replayed_answers': 'server answers kept briefly to repeat a request safely',
        'downloads': 'the list of prepared downloads',
        'unlinked': 'nothing ties its rows to an organization',
    },
    'pl': {
        'title': 'Kopia Twoich danych',
        'intro': (
            'Wszystko, co Twoja organizacja ma w Inventari: zapisy i przesłane '
            'pliki. Tej kopii nie można wczytać z powrotem do Inventari; do '
            'odtworzenia instalacji służy kopia zapasowa serwera.'
        ),
        'format_title': 'Format',
        'format': (
            'Każdy plik w `data/` zawiera zapisy z jednej tabeli w formacie '
            'JSON Lines: tekst UTF-8, jeden obiekt JSON w wierszu, jeden wiersz '
            'na zapis, klucze nazwane jak kolumny. Czas jest w formacie ISO 8601, '
            'liczby są dokładne, a zapisy wskazują na siebie przez `id`. Tabela '
            'bez zapisów nie ma pliku.'
        ),
        'records_title': 'Zapisy',
        'refers_to': 'wskazuje na',
        'omitted': 'pominięto',
        'files_title': 'Przesłane pliki',
        'files': (
            'Liczba plików w `files/`: {count} (zdjęcia, załączniki, logo i inne '
            'przesłane pliki). Zapis, który wymienia '
            '`{organization_id}/items/photo.webp`, wskazuje na '
            '`files/items/photo.webp`.'
        ),
        'missing': 'Tych plików nie znaleziono na serwerze:',
        'left_title': 'Czego tu nie ma',
        'secrets': (
            'Hasła, tokeny logowania i dostępu, klucze API, kody zaproszeń i inne '
            'zapisane sekrety nigdy nie trafiają do kopii. Kolumny, które je '
            'przechowują, są wyżej oznaczone jako pominięte, a sekret zapisany w '
            'ustawieniach lub historii ma wartość `null`.'
        ),
        'tables_left': 'Te tabele są pominięte w całości:',
        'installation': 'należy do instalacji na serwerze, nie do jednej organizacji',
        'schema': 'wersja struktury bazy danych',
        'mail_queue': 'e-maile czekające na wysłanie, z linkami do logowania',
        'event_queue': 'kolejka powiadomień dla innych systemów',
        'replayed_answers': (
            'odpowiedzi serwera trzymane krótko, by bezpiecznie powtórzyć żądanie'
        ),
        'downloads': 'lista przygotowanych plików do pobrania',
        'unlinked': 'nic nie wiąże jej wierszy z organizacją',
    },
    'de': {
        'title': 'Eine Kopie Ihrer Daten',
        'intro': (
            'Alles, was Ihre Organisation in Inventari hat: ihre Datensätze und '
            'hochgeladenen Dateien. Diese Kopie lässt sich nicht wieder in '
            'Inventari einlesen; eine Installation stellt man mit der '
            'Serversicherung wieder her.'
        ),
        'format_title': 'Das Format',
        'format': (
            'Jede Datei in `data/` enthält die Datensätze einer Tabelle im Format '
            'JSON Lines: UTF-8-Text mit einem JSON-Objekt je Zeile, eine Zeile je '
            'Datensatz, die Schlüssel heißen wie die Spalten. Zeiten sind nach '
            'ISO 8601, Mengen und Beträge sind exakte Dezimalzahlen, und '
            'Datensätze verweisen über `id` aufeinander. Eine Tabelle ohne '
            'Datensätze hat keine Datei.'
        ),
        'records_title': 'Datensätze',
        'refers_to': 'verweist auf',
        'omitted': 'ausgelassen',
        'files_title': 'Hochgeladene Dateien',
        'files': (
            'Dateien in `files/`: {count} (Fotos, Anhänge, das Logo und andere '
            'Uploads). Nennt ein Datensatz `{organization_id}/items/photo.webp`, '
            'ist `files/items/photo.webp` gemeint.'
        ),
        'missing': 'Diese Dateien waren auf dem Server nicht zu finden:',
        'left_title': 'Was nicht enthalten ist',
        'secrets': (
            'Passwörter, Anmelde- und Zugriffstoken, API-Schlüssel, '
            'Einladungscodes und andere gespeicherte Geheimnisse sind nie '
            'enthalten. Die Spalten dafür sind oben als ausgelassen aufgeführt, '
            'und ein Geheimnis in Einstellungen oder Verlauf steht als `null` da.'
        ),
        'tables_left': 'Diese Tabellen fehlen ganz:',
        'installation': 'gehört zur Serverinstallation, nicht zu einer Organisation',
        'schema': 'die Version der Datenbankstruktur',
        'mail_queue': 'noch zu versendende E-Mails, die Anmeldelinks enthalten',
        'event_queue': 'die Warteschlange für Meldungen an andere Systeme',
        'replayed_answers': (
            'Serverantworten, die kurz gespeichert werden, um eine Anfrage sicher '
            'zu wiederholen'
        ),
        'downloads': 'die Liste vorbereiteter Downloads',
        'unlinked': 'nichts ordnet ihre Zeilen einer Organisation zu',
    },
    'fr': {
        'title': 'Une copie de vos données',
        'intro': (
            'Tout ce que votre organisation possède dans Inventari : ses '
            'enregistrements et ses fichiers envoyés. Cette copie ne peut pas être '
            'réimportée dans Inventari ; pour restaurer une installation, utilisez '
            'la sauvegarde du serveur.'
        ),
        'format_title': 'Le format',
        'format': (
            'Chaque fichier de `data/` contient les enregistrements d’une table au '
            'format JSON Lines : du texte UTF-8 avec un objet JSON par ligne, une '
            'ligne par enregistrement, les clés portant le nom des colonnes. Les '
            'heures suivent ISO 8601, les quantités sont des décimaux exacts et '
            'les enregistrements se désignent par leur `id`. Une table sans '
            'enregistrement n’a pas de fichier.'
        ),
        'records_title': 'Enregistrements',
        'refers_to': 'renvoie à',
        'omitted': 'omis',
        'files_title': 'Fichiers envoyés',
        'files': (
            'Fichiers dans `files/` : {count} (photos, pièces jointes, logo et '
            'autres envois). Un enregistrement qui cite '
            '`{organization_id}/items/photo.webp` désigne '
            '`files/items/photo.webp`.'
        ),
        'missing': 'Ces fichiers sont introuvables sur le serveur :',
        'left_title': 'Ce qui n’y est pas',
        'secrets': (
            'Les mots de passe, jetons de connexion et d’accès, clés d’API, codes '
            'd’invitation et autres secrets enregistrés ne sont jamais inclus. '
            'Les colonnes qui les contiennent sont indiquées comme omises '
            'ci-dessus, et un secret conservé dans les réglages ou l’historique '
            'vaut `null`.'
        ),
        'tables_left': 'Ces tables sont omises en entier :',
        'installation': 'appartient à l’installation du serveur, pas à une organisation',
        'schema': 'la version de la structure de la base',
        'mail_queue': 'les e-mails en attente d’envoi, qui portent des liens de connexion',
        'event_queue': 'la file qui transmet les avis à d’autres systèmes',
        'replayed_answers': (
            'des réponses du serveur gardées peu de temps pour répéter une requête '
            'sans risque'
        ),
        'downloads': 'la liste des téléchargements préparés',
        'unlinked': 'rien ne rattache ses lignes à une organisation',
    },
    'es': {
        'title': 'Una copia de sus datos',
        'intro': (
            'Todo lo que su organización tiene en Inventari: sus registros y los '
            'archivos subidos. Esta copia no se puede volver a cargar en '
            'Inventari; para restaurar una instalación, use la copia de seguridad '
            'del servidor.'
        ),
        'format_title': 'El formato',
        'format': (
            'Cada archivo de `data/` contiene los registros de una tabla en formato '
            'JSON Lines: texto UTF-8 con un objeto JSON por línea, una línea por '
            'registro, con claves llamadas como las columnas. Las horas siguen '
            'ISO 8601, las cantidades son decimales exactos y los registros se '
            'enlazan por `id`. Una tabla sin registros no tiene archivo.'
        ),
        'records_title': 'Registros',
        'refers_to': 'remite a',
        'omitted': 'omitido',
        'files_title': 'Archivos subidos',
        'files': (
            'Archivos en `files/`: {count} (fotos, adjuntos, el logotipo y otras '
            'subidas). Si un registro nombra '
            '`{organization_id}/items/photo.webp`, se refiere a '
            '`files/items/photo.webp`.'
        ),
        'missing': 'Estos archivos no se encontraron en el servidor:',
        'left_title': 'Lo que no está',
        'secrets': (
            'Las contraseñas, los tokens de sesión y de acceso, las claves de API, '
            'los códigos de invitación y otros secretos guardados nunca se '
            'incluyen. Las columnas que los contienen figuran arriba como '
            'omitidas, y un secreto guardado en los ajustes o en el historial '
            'aparece como `null`.'
        ),
        'tables_left': 'Estas tablas se omiten por completo:',
        'installation': 'pertenece a la instalación del servidor, no a una organización',
        'schema': 'la versión de la estructura de la base de datos',
        'mail_queue': 'correos pendientes de envío, con enlaces de acceso',
        'event_queue': 'la cola que entrega avisos a otros sistemas',
        'replayed_answers': (
            'respuestas del servidor guardadas un rato para repetir una petición '
            'sin riesgo'
        ),
        'downloads': 'la lista de descargas preparadas',
        'unlinked': 'nada vincula sus filas con una organización',
    },
    'pt': {
        'title': 'Uma cópia dos seus dados',
        'intro': (
            'Tudo o que a sua organização tem no Inventari: os registos e os '
            'ficheiros carregados. Esta cópia não pode ser carregada de volta no '
            'Inventari; para restaurar uma instalação, use a cópia de segurança do '
            'servidor.'
        ),
        'format_title': 'O formato',
        'format': (
            'Cada ficheiro em `data/` contém os registos de uma tabela no formato '
            'JSON Lines: texto UTF-8 com um objeto JSON por linha, uma linha por '
            'registo, com chaves com o nome das colunas. As horas seguem a ISO '
            '8601, as quantidades são decimais exatos e os registos ligam-se por '
            '`id`. Uma tabela sem registos não tem ficheiro.'
        ),
        'records_title': 'Registos',
        'refers_to': 'remete para',
        'omitted': 'omitido',
        'files_title': 'Ficheiros carregados',
        'files': (
            'Ficheiros em `files/`: {count} (fotografias, anexos, o logótipo e '
            'outros carregamentos). Um registo que refira '
            '`{organization_id}/items/photo.webp` aponta para '
            '`files/items/photo.webp`.'
        ),
        'missing': 'Estes ficheiros não foram encontrados no servidor:',
        'left_title': 'O que não está aqui',
        'secrets': (
            'Palavras-passe, tokens de sessão e de acesso, chaves de API, códigos '
            'de convite e outros segredos guardados nunca são incluídos. As '
            'colunas que os guardam aparecem acima como omitidas, e um segredo '
            'guardado nas definições ou no histórico aparece como `null`.'
        ),
        'tables_left': 'Estas tabelas são omitidas por inteiro:',
        'installation': 'pertence à instalação do servidor, não a uma organização',
        'schema': 'a versão da estrutura da base de dados',
        'mail_queue': 'e-mails por enviar, que levam ligações de início de sessão',
        'event_queue': 'a fila que entrega avisos a outros sistemas',
        'replayed_answers': (
            'respostas do servidor guardadas por pouco tempo para repetir um pedido '
            'em segurança'
        ),
        'downloads': 'a lista de transferências preparadas',
        'unlinked': 'nada liga as suas linhas a uma organização',
    },
}


def _data_line(table: TableFile, labels: dict[str, str]) -> str:
    line = f'- `data/{table.table}.jsonl`: {table.rows}'
    if table.references:
        targets = ', '.join(
            f'`{column}` → `{target}`' for column, target in table.references
        )
        line += f'; {labels["refers_to"]}: {targets}'
    if table.omitted:
        columns = ', '.join(f'`{column}`' for column in table.omitted)
        line += f'; {labels["omitted"]}: {columns}'
    return line


def _section(title: str, *paragraphs: str) -> Sequence[str]:
    return [f'## {title}', *paragraphs]


def readme(contents: Contents, lang: Language) -> str:
    """The README.md of an archive holding *contents*."""
    labels = _LABELS.get(lang, _LABELS['en'])
    blocks = [f'# {labels["title"]}', labels['intro']]
    blocks += _section(labels['format_title'], labels['format'])
    blocks += _section(
        labels['records_title'],
        '\n'.join(_data_line(table, labels) for table in contents.tables),
    )
    blocks += _section(
        labels['files_title'],
        labels['files'].format(
            count=contents.files, organization_id=contents.organization_id
        ),
    )
    if contents.missing_files:
        blocks += [
            labels['missing'],
            '\n'.join(f'- `{name}`' for name in contents.missing_files),
        ]
    reasons: dict[str, list[str]] = {}
    for table, reason in contents.left_out.items():
        reasons.setdefault(reason, []).append(f'`{table}`')
    blocks += _section(
        labels['left_title'],
        labels['secrets'],
        labels['tables_left'],
        '\n'.join(
            f'- {", ".join(tables)}: {labels[reason]}'
            for reason, tables in reasons.items()
        ),
    )
    return '\n\n'.join(blocks) + '\n'
